//! Applications whose code is uploaded as a zip file.

use std::collections::HashMap;
use std::io::{self, Read, Seek, Write};
use std::path::PathBuf;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{Multipart, Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde_json::json;
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;
use zip::ZipArchive;

use crate::access::Actor;
use crate::apps::{build_server, load, start_deploy};
use crate::build::is_repo_path;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Event, Feed, as_root};
use crate::swarm::{self, Service};
use crate::util::{quote, random};
use crate::{App, servers};

const MAX_UPLOAD: u64 = 2 << 30;
const MAX_UNPACKED: u64 = 10 << 30;
const MAX_TEXT: usize = 64 * 1024;
const MAX_FIELDS: usize = 20;
const MAX_FILES: usize = 300_000;
const COMPLETE: &str = ".opendeploy-complete";

pub fn form(s: &Service, base: &str) -> Html {
    html! {
        form method="post" enctype="multipart/form-data" action=(format!("{base}/upload")) {
            label { "Zip file with the code" input name="zip" type="file" accept=".zip,application/zip" required; }
            label { "Folder in the zip file" input name="folder" value=(s.text("dropBuildPath")) placeholder="/" autocapitalize="off"; }
            button { "Upload and deploy" }
        }
        p.muted { "The file replaces the code that was uploaded before. Deploy builds the uploaded code again." }
    }
}

/// A file of this machine that disappears with the value.
pub struct Temporary(pub PathBuf);

impl Drop for Temporary {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub async fn upload(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    mut form: Multipart,
) -> AppResult<Redirect> {
    let result = receive(&app, &actor, &id, &mut form).await;
    if result.is_err() {
        // A browser that is still sending would show a broken connection instead of the message.
        let rest = async { while let Ok(Some(_)) = form.next_field().await {} };
        let _ = tokio::time::timeout(Duration::from_secs(60), rest).await;
    }
    result
}

/// What a form brought: its fields, and its file on this machine.
pub struct Received {
    pub fields: HashMap<String, String>,
    pub file_name: String,
    pub file: Option<Temporary>,
}

/// Keeps the file on disk first, because the fields that say where it belongs may come after it.
pub async fn collect(form: &mut Multipart, file_field: &str) -> AppResult<Received> {
    let lost = |_| AppError::BadRequest("The upload was interrupted.".into());
    let mut received = Received {
        fields: HashMap::new(),
        file_name: String::new(),
        file: None,
    };
    while let Some(mut field) = form.next_field().await.map_err(lost)? {
        let name = field.name().unwrap_or("").to_string();
        if name != file_field {
            let mut text = Vec::new();
            while let Some(piece) = field.chunk().await.map_err(lost)? {
                text.extend_from_slice(&piece);
                if text.len() > MAX_TEXT || received.fields.len() > MAX_FIELDS {
                    return bad("A field of the form is too long.");
                }
            }
            let text = String::from_utf8_lossy(&text).trim().to_string();
            received.fields.insert(name, text);
            continue;
        }
        received.file_name = field.file_name().unwrap_or("").to_string();
        let path = std::env::temp_dir().join(format!("opendeploy-upload-{}", random(20)));
        let mut options = tokio::fs::OpenOptions::new();
        options.write(true).create_new(true).mode(0o600);
        let mut file = options.open(&path).await?;
        let temporary = Temporary(path);
        let mut size = 0;
        while let Some(piece) = field.chunk().await.map_err(lost)? {
            size += piece.len() as u64;
            if size > MAX_UPLOAD {
                return bad("The file is larger than 2 GB.");
            }
            file.write_all(&piece).await?;
        }
        file.flush().await?;
        received.file = Some(temporary);
    }
    Ok(received)
}

async fn receive(app: &App, actor: &Actor, id: &str, form: &mut Multipart) -> AppResult<Redirect> {
    let s = load(app, actor, id).await?;
    servers::open(app, actor, build_server(&s)).await?;
    let mut form = collect(form, "zip").await?;
    let folder = form.fields.remove("folder").unwrap_or_default();
    Ok(Redirect::to(
        &deploy(app, actor, id, &folder, form.file).await?,
    ))
}

/// Puts the code of the zip file on the server and deploys it. Returns the address of the job.
pub async fn deploy(
    app: &App,
    actor: &Actor,
    id: &str,
    folder: &str,
    zip: Option<Temporary>,
) -> AppResult<String> {
    let s = load(app, actor, id).await?;
    let (_, target) = servers::open(app, actor, build_server(&s)).await?;
    let Some(zip) = zip else {
        return bad("Choose a zip file.");
    };
    if !is_repo_path(folder) {
        return bad("Enter a path inside the zip file.");
    }

    let lock = swarm::lock(app, &s.id)?;
    let dir = quote(&s.dir()?);
    // The code of before stays until the new one is there completely.
    let unpack = format!(
        "set -e
mkdir -p {dir}
new=$(mktemp -d {dir}/.upload-XXXXXX); trap 'rm -rf \"$new\"' EXIT
tar -xof - -C \"$new\"
[ -f \"$new/{COMPLETE}\" ] || {{ echo 'The code did not arrive completely.' >&2; exit 1; }}
rm -f \"$new/{COMPLETE}\"; chmod 755 \"$new\"
rm -rf {dir}/code; mv \"$new\" {dir}/code"
    );
    let mut session = target.start(&as_root(&unpack), None).await?;
    let input = session.input.clone();
    let pack = tokio::task::spawn_blocking(move || {
        let file = std::fs::File::open(&zip.0)?;
        let result = repack(file, Pipe(input.clone()));
        let _ = input.blocking_send(Feed::End);
        result
    });
    let mut errors = String::new();
    let code = loop {
        match session.output.recv().await {
            Some(Event::Exit(code)) => break code,
            Some(Event::Error(text)) if errors.len() < 4096 => {
                errors += &String::from_utf8_lossy(&text)
            }
            Some(_) => {}
            None => break 255,
        }
    };
    drop(session);
    let packed = pack.await.map_err(anyhow::Error::from)?;
    if code != 0 && !matches!(packed, Err(AppError::BadRequest(_))) {
        return Err(AppError::Remote(format!(
            "Unpacking the code on the server failed.\n{}",
            errors.trim()
        )));
    }
    packed?;
    swarm::update(
        app,
        "application",
        &s.id,
        &json!({"sourceType": "drop", "dropBuildPath": folder}),
    )
    .await?;
    drop(lock);
    start_deploy(app, actor, id, Some("Uploaded code")).await
}

struct Pipe(mpsc::Sender<Feed>);

impl Write for Pipe {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        self.0
            .blocking_send(Feed::Data(Bytes::copy_from_slice(data)))
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        Ok(data.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// The parts of a path in the archive, or an error if it leads out of it.
fn parts(name: &str) -> AppResult<Vec<&str>> {
    let parts: Vec<&str> = name
        .split(['/', '\\'])
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    if name.starts_with(['/', '\\']) || name.contains('\0') || parts.contains(&"..") {
        return bad(format!(
            "The zip file has an entry outside its folder: {name}"
        ));
    }
    Ok(parts)
}

/// Turns the zip file into a tar stream, because servers can unpack that without extra packages.
/// Nothing but plain files and folders passes, so unpacking as root cannot leave the new folder.
fn repack(zip: impl Read + Seek, out: impl Write) -> AppResult<()> {
    let broken = |e: zip::result::ZipError| {
        AppError::BadRequest(format!("The zip file cannot be read: {e}."))
    };
    let mut zip = ZipArchive::new(zip).map_err(broken)?;
    if zip.len() > MAX_FILES {
        return bad(format!("The zip file has more than {MAX_FILES} entries."));
    }
    let names: Vec<String> = zip
        .file_names()
        .map(|n| n.map(|n| n.into_owned()))
        .collect::<Result<_, _>>()
        .map_err(broken)?;
    let root = common_folder(&names)?;
    let mut tar = tar::Builder::new(io::BufWriter::with_capacity(64 * 1024, out));
    let (mut left, mut files) = (MAX_UNPACKED, 0);
    for i in 0..zip.len() {
        let entry = zip.by_index(i).map_err(broken)?;
        let name = entry.name().map_err(broken)?.into_owned();
        let mut path = parts(&name)?;
        if path.first() == Some(&"__MACOSX") {
            continue;
        }
        if root.is_some() {
            path.remove(0);
        }
        if path.is_empty() {
            continue;
        }
        let mode = entry.unix_mode().unwrap_or(0);
        if !matches!(mode & 0o170000, 0 | 0o100000 | 0o040000) {
            return bad(format!(
                "The zip file may contain only files and folders, but {name} is a link or a device."
            ));
        }
        let path = path.join("/");
        let mut header = tar::Header::new_gnu();
        header.set_mtime(0);
        if entry.is_dir() {
            header.set_entry_type(tar::EntryType::Directory);
            header.set_mode(0o755);
            header.set_size(0);
            tar.append_data(&mut header, format!("{path}/"), io::empty())?;
            continue;
        }
        let size = entry.size();
        if size > left {
            return bad("The unpacked code would be larger than 10 GB.");
        }
        left -= size;
        header.set_mode(if mode & 0o111 != 0 { 0o755 } else { 0o644 });
        header.set_size(size);
        // The size comes from the archive, and a wrong one would shift everything after it.
        let mut content = Counted(entry.take(size), 0);
        tar.append_data(&mut header, &path, &mut content)
            .map_err(|e| match e.kind() {
                io::ErrorKind::BrokenPipe => AppError::from(e),
                _ => AppError::BadRequest(format!("{name} in the zip file cannot be read: {e}.")),
            })?;
        if content.1 != size {
            return bad(format!("{name} in the zip file is damaged."));
        }
        files += 1;
    }
    if files == 0 {
        return bad("The zip file has no files.");
    }
    let mut header = tar::Header::new_gnu();
    header.set_mode(0o600);
    header.set_size(0);
    tar.append_data(&mut header, COMPLETE, io::empty())?;
    tar.into_inner()?.flush()?;
    Ok(())
}

struct Counted<R>(R, u64);

impl<R: Read> Read for Counted<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let n = self.0.read(buffer)?;
        self.1 += n as u64;
        Ok(n)
    }
}

/// The folder that holds everything, as in archives that GitHub and desktops make.
fn common_folder(names: &[String]) -> AppResult<Option<String>> {
    let mut root = None;
    for name in names {
        let parts = parts(name)?;
        let Some(first) = parts.first().filter(|p| **p != "__MACOSX") else {
            continue;
        };
        let is_file = parts.len() == 1 && !name.ends_with(['/', '\\']);
        if is_file || root.is_some_and(|r| r != *first) {
            return Ok(None);
        }
        root = Some(*first);
    }
    Ok(root.map(str::to_string))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use zip::write::{SimpleFileOptions, ZipWriter};

    fn pack(files: &[(&str, &str, u32)]) -> io::Cursor<Vec<u8>> {
        let mut zip = ZipWriter::new(io::Cursor::new(Vec::new()));
        for (name, content, mode) in files {
            let options = SimpleFileOptions::default().unix_permissions(*mode);
            if name.ends_with('/') {
                zip.add_directory(*name, options).unwrap();
            } else {
                zip.start_file(*name, options).unwrap();
                zip.write_all(content.as_bytes()).unwrap();
            }
        }
        zip.finish().unwrap()
    }

    fn unpack(files: &[(&str, &str, u32)]) -> AppResult<BTreeMap<String, (String, u32)>> {
        let mut out = Vec::new();
        repack(pack(files), &mut out)?;
        let mut tar = tar::Archive::new(&out[..]);
        Ok(tar
            .entries()
            .unwrap()
            .map(|e| {
                let mut e = e.unwrap();
                let name = e.path().unwrap().display().to_string();
                let mode = e.header().mode().unwrap();
                let mut text = String::new();
                e.read_to_string(&mut text).unwrap();
                (name, (text, mode))
            })
            .collect())
    }

    #[test]
    fn a_single_folder_is_removed() {
        let long = format!("app/{}/x.txt", "d".repeat(150));
        let files = unpack(&[
            ("app/", "", 0o755),
            ("app/run.sh", "hi", 0o755),
            (&long, "deep", 0o644),
            ("__MACOSX/app/._run.sh", "junk", 0o644),
        ])
        .unwrap();
        assert_eq!(files["run.sh"], ("hi".into(), 0o755));
        assert_eq!(files[&long[4..]].0, "deep");
        assert!(files.contains_key(COMPLETE) && files.len() == 3);
    }

    #[test]
    fn several_entries_stay_where_they_are() {
        let files = unpack(&[("Dockerfile", "a", 0o644), ("src/x", "b", 0o600)]).unwrap();
        assert!(files.contains_key("Dockerfile") && files.contains_key("src/x"));
        let files = unpack(&[("a/x", "", 0o644), ("b/x", "", 0o644)]).unwrap();
        assert!(files.contains_key("a/x"));
    }

    #[test]
    fn entries_cannot_leave_the_folder() {
        for name in ["../x", "a/../../x", "/etc/passwd", "..\\x", "\\x"] {
            assert!(parts(name).is_err(), "{name}");
        }
        assert_eq!(parts("a\\b/./c").unwrap(), ["a", "b", "c"]);
        assert!(repack(io::Cursor::new(b"not a zip".to_vec()), io::sink()).is_err());
        assert!(unpack(&[("a/", "", 0o755)]).is_err());
    }

    #[test]
    fn links_are_refused() {
        let mut zip = ZipWriter::new(io::Cursor::new(Vec::new()));
        zip.add_symlink("x", "/etc", SimpleFileOptions::default())
            .unwrap();
        let error = repack(zip.finish().unwrap(), io::sink());
        assert!(matches!(error, Err(AppError::BadRequest(_))));
    }
}
