//! The zip file that holds a backup of OpenDeploy, in the layout of the TypeScript build. Runs as a
//! separate process, because only root may read all files.

use std::collections::HashMap;
use std::fs::{self, File, Metadata, Permissions};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::os::unix::fs::{MetadataExt, PermissionsExt, lchown, symlink};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use zip::write::{SimpleFileOptions, StreamWriter};
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const DATABASE: &str = "database.sql";
pub const FILES: &str = "filesystem";
pub const KEYS: &str = "encryption.key";
/// Folders inside /etc/dokploy that restoring works with.
pub const STAGE: &str = ".restore-";
pub const BEFORE: &str = ".before-restore";
/// Not part of the TypeScript build's files, which ignores it.
const OWNERS: &str = "owners.json";

fn skipped(path: &Path) -> bool {
    let parts: Vec<&str> = path.iter().filter_map(|p| p.to_str()).collect();
    match parts.as_slice() {
        [first] => matches!(*first, "volume-backups" | KEYS | BEFORE) || first.starts_with(STAGE),
        ["applications" | "compose", _, "code", ".git"] => true,
        _ => false,
    }
}

type Zip<W> = ZipWriter<StreamWriter<W>>;

struct Packer<W: Write> {
    zip: Zip<W>,
    base: PathBuf,
    owners: Vec<(u32, u32, String)>,
}

impl<W: Write> Packer<W> {
    fn options(mode: u32) -> SimpleFileOptions {
        SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .large_file(true)
            .unix_permissions(mode & 0o7777)
    }

    fn file(&mut self, name: &str, mode: u32, from: impl Read) -> Result<()> {
        self.zip.start_file(name, Self::options(mode))?;
        io::copy(&mut BufReader::with_capacity(1 << 18, from), &mut self.zip)?;
        Ok(())
    }

    fn entry(&mut self, path: &Path, meta: &Metadata) -> Result<()> {
        let relative = path.strip_prefix(&self.base)?;
        let Some(text) = relative.to_str() else {
            eprintln!(
                "Left out, because its name is not UTF-8: {}",
                path.display()
            );
            return Ok(());
        };
        let name = format!("{FILES}/{text}");
        let kind = meta.file_type();
        if kind.is_dir() {
            self.zip.add_directory(&*name, Self::options(meta.mode()))?;
        } else if kind.is_symlink() {
            let target = fs::read_link(path)?;
            self.zip
                .add_symlink(&*name, target.to_string_lossy(), Self::options(0o777))?;
        } else if kind.is_file() {
            // Services may delete their files at any moment.
            match File::open(path) {
                Ok(file) => self.file(&name, meta.mode(), file)?,
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
                Err(e) => return Err(e).with_context(|| path.display().to_string()),
            }
        } else {
            return Ok(());
        }
        if (meta.uid(), meta.gid()) != (0, 0) {
            self.owners.push((meta.uid(), meta.gid(), text.into()));
        }
        Ok(())
    }

    fn folder(&mut self, folder: &Path) -> Result<()> {
        let mut paths = match fs::read_dir(folder) {
            Ok(entries) => entries
                .map(|e| e.map(|e| e.path()))
                .collect::<io::Result<Vec<_>>>()?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e).with_context(|| folder.display().to_string()),
        };
        paths.sort();
        for path in paths {
            if skipped(path.strip_prefix(&self.base)?) {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            self.entry(&path, &meta)?;
            if meta.is_dir() {
                self.folder(&path)?;
            }
        }
        Ok(())
    }
}

/// `keys` lets another server read the encrypted variables.
fn pack(base: &Path, database: &Path, keys: Option<&str>, out: impl Write) -> Result<()> {
    let mut p = Packer {
        zip: ZipWriter::new_stream(BufWriter::with_capacity(1 << 18, out)),
        base: base.into(),
        owners: Vec::new(),
    };
    p.file(DATABASE, 0o600, File::open(database)?)?;
    p.zip
        .add_directory(FILES, Packer::<io::Sink>::options(0o755))?;
    if let Some(keys) = keys {
        p.file(&format!("{FILES}/{KEYS}"), 0o600, keys.as_bytes())?;
    }
    p.folder(base)?;
    let owners = serde_json::to_vec(&p.owners)?;
    p.file(OWNERS, 0o600, owners.as_slice())?;
    p.zip.finish()?.into_inner().flush()?;
    Ok(())
}

/// Writes the files below `out/filesystem` and the dump to `out/database.sql`.
fn unpack(archive: &Path, out: &Path) -> Result<()> {
    let mut zip =
        ZipArchive::new(BufReader::new(File::open(archive)?)).context("This is not a zip file")?;
    let files = out.join(FILES);
    let mut found = false;
    let mut owners = HashMap::new();
    let mut modes = Vec::new();
    let mut links = Vec::new();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        let Some(name) = entry.enclosed_name() else {
            bail!("The file holds an unsafe path");
        };
        let path = out.join(&name);
        if name == Path::new(OWNERS) {
            let list: Vec<(u32, u32, String)> = serde_json::from_reader(entry)?;
            owners = list
                .into_iter()
                .map(|(u, g, p)| (files.join(p), (u, g)))
                .collect();
            continue;
        }
        if name == Path::new(DATABASE) {
            found = true;
        } else if !name.starts_with(FILES) {
            continue;
        }
        if entry.is_symlink() {
            let mut target = String::new();
            entry.read_to_string(&mut target)?;
            links.push((path, target));
            continue;
        }
        let folder = entry.is_dir();
        modes.push((path.clone(), entry.unix_mode().map(|m| m & 0o7777)));
        if folder {
            fs::create_dir_all(&path)?;
            continue;
        }
        fs::create_dir_all(path.parent().context("a file without a folder")?)?;
        let mut file = File::create(&path)?;
        // Readable only for root until the saved rights are set.
        file.set_permissions(Permissions::from_mode(0o600))?;
        io::copy(&mut entry, &mut file)
            .with_context(|| format!("{} is damaged", name.display()))?;
    }
    if !found || !files.is_dir() {
        bail!("The file holds no {DATABASE} or no {FILES}, so it is not a backup of OpenDeploy");
    }
    // Last, so that no file is written through a link to somewhere else.
    for (path, target) in &links {
        fs::create_dir_all(path.parent().context("a link without a folder")?)?;
        symlink(target, path)?;
    }
    for (path, (user, group)) in &owners {
        if path.symlink_metadata().is_ok() {
            lchown(path, Some(*user), Some(*group))?;
        }
    }
    for (path, mode) in modes.iter().rev() {
        if let Some(mode) = mode {
            fs::set_permissions(path, Permissions::from_mode(*mode))?;
        }
    }
    Ok(())
}

/// Handles `pack BASE DATABASE`, which writes to its output, and `unpack FILE FOLDER`.
/// For the installer, which needs Docker before there is a database.
fn prepare() -> Result<()> {
    let status = std::process::Command::new("sh")
        .args(["-c", &crate::setup::prepare_script()])
        .status()?;
    anyhow::ensure!(status.success(), "the server could not be prepared");
    Ok(())
}

pub fn command(args: &[String]) -> Option<Result<()>> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["pack", base, database] => {
            let keys = std::env::var("BACKUP_KEYS").ok().filter(|k| !k.is_empty());
            Some(pack(
                Path::new(base),
                Path::new(database),
                keys.as_deref(),
                io::stdout().lock(),
            ))
        }
        ["version"] => {
            println!("{}", crate::update::VERSION);
            Some(Ok(()))
        }
        ["prepare"] => Some(prepare()),
        ["unpack", archive, out] => Some(unpack(Path::new(archive), Path::new(out))),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_backup_holds_what_is_needed_and_comes_back() {
        let root =
            std::env::temp_dir().join(format!("opendeploy-archive-{}", crate::util::random(8)));
        let base = root.join("base");
        for folder in [
            "compose/a/code/.git",
            "compose/a/files/.git",
            "volume-backups",
            ".before-restore",
            ".restore-1",
            "empty",
        ] {
            fs::create_dir_all(base.join(folder)).unwrap();
        }
        let long = vec![7u8; 700_000];
        for (file, text) in [
            ("compose/a/code/.git/x", &b"no"[..]),
            ("compose/a/files/.git/y", b"yes"),
            ("volume-backups/z", b"no"),
            ("encryption.key", b"old"),
            ("big", &long),
            ("run", b"#!/bin/sh"),
        ] {
            fs::write(base.join(file), text).unwrap();
        }
        fs::set_permissions(base.join("run"), Permissions::from_mode(0o750)).unwrap();
        symlink("/etc/passwd", base.join("link")).unwrap();
        fs::write(root.join("db"), "dump").unwrap();
        let zip = root.join("b.zip");
        pack(
            &base,
            &root.join("db"),
            Some("k1"),
            File::create(&zip).unwrap(),
        )
        .unwrap();

        let out = root.join("out");
        unpack(&zip, &out).unwrap();
        let read = |p: &str| fs::read(out.join(FILES).join(p));
        assert_eq!(fs::read(out.join(DATABASE)).unwrap(), b"dump");
        assert_eq!(read(KEYS).unwrap(), b"k1");
        assert_eq!(read("big").unwrap(), long);
        assert_eq!(read("compose/a/files/.git/y").unwrap(), b"yes");
        assert!(out.join(FILES).join("empty").is_dir());
        for gone in [
            "compose/a/code/.git",
            "volume-backups",
            BEFORE,
            ".restore-1",
        ] {
            assert!(!out.join(FILES).join(gone).exists(), "{gone}");
        }
        let run = fs::metadata(out.join(FILES).join("run")).unwrap();
        assert_eq!(run.mode() & 0o777, 0o750);
        assert_eq!(
            fs::read_link(out.join(FILES).join("link")).unwrap(),
            Path::new("/etc/passwd")
        );

        fs::write(root.join("bad.zip"), "x").unwrap();
        assert!(unpack(&root.join("bad.zip"), &root.join("o2")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
