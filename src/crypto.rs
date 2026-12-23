use std::sync::LazyLock;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{Context, Result, bail};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use rand::Rng;
use sha2::{Digest, Sha256};

const PREFIX: &str = "enc:v1:";
const LEGACY_SECRET: &str = "better-auth-secret-123456789";
const RESTORED_KEYS: &str = "/etc/dokploy/encryption.key";

type Key = [u8; 32];

/// The derived keys in the format of the TypeScript build. They read saved values, but unlike the
/// secrets themselves they cannot forge a session.
pub fn export() -> String {
    let known = derive(LEGACY_SECRET);
    let mut keys = vec![KEYS.primary];
    for key in &KEYS.fallbacks {
        if *key != known && !keys.contains(key) {
            keys.push(*key);
        }
    }
    keys.iter().map(hex::encode).collect::<Vec<_>>().join("\n")
}

fn read_keys(text: &str) -> impl Iterator<Item = Key> {
    text.lines()
        .filter_map(|l| Key::try_from(hex::decode(l.trim()).ok()?).ok())
}

/// Whether a saved value can be read with the current keys or those in `more`.
pub fn readable(value: &str, more: &str) -> bool {
    decrypt(value).is_ok() || read_keys(more).any(|k| open(&[k], value).is_ok())
}

struct Keys {
    primary: Key,
    fallbacks: Vec<Key>,
}

fn derive(secret: &str) -> Key {
    let mut mac =
        <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("any key length works");
    mac.update(b"dokploy:db-encryption:v1");
    mac.finalize().into_bytes().into()
}

fn read_secret(name: &str) -> Option<String> {
    let set = |n: &str| std::env::var(n).ok().filter(|v| !v.is_empty());
    set(name).or_else(|| {
        let path = set(&format!("{name}_FILE"))?;
        match std::fs::read_to_string(&path) {
            Ok(text) => Some(text.trim().to_string()),
            Err(e) => panic!("{name}_FILE points to {path}, which cannot be read: {e}"),
        }
    })
}

static AUTH_SECRET: LazyLock<String> = LazyLock::new(|| {
    read_secret("BETTER_AUTH_SECRET").unwrap_or_else(|| {
        tracing::warn!(
            "BETTER_AUTH_SECRET is not set. Stored variables are encrypted with a publicly known key."
        );
        LEGACY_SECRET.into()
    })
});

static KEYS: LazyLock<Keys> = LazyLock::new(|| {
    let auth = &*AUTH_SECRET;
    let encryption = read_secret("ENCRYPTION_KEY");
    let primary = derive(encryption.as_deref().unwrap_or(auth));
    let mut fallbacks = vec![derive(auth), derive(LEGACY_SECRET)];
    // Left there when a backup made on another server was restored with its key.
    if let Ok(text) = std::fs::read_to_string(RESTORED_KEYS) {
        fallbacks.extend(read_keys(&text));
    }
    Keys { primary, fallbacks }
});

/// Reads the secrets now, so a bad configuration stops the program at startup.
pub fn init() {
    LazyLock::force(&KEYS);
}

/// What Traefik adds to requests for this panel, so that they can be told from others that claim
/// to have come through it. There is none while the secret is a known one.
pub fn proxy_mark() -> Option<String> {
    ssh_ready().then(|| hex::encode(Sha256::digest(format!("panel proxy {}", *AUTH_SECRET))))
}

pub fn ssh_ready() -> bool {
    AUTH_SECRET.len() >= 32
        && *AUTH_SECRET != LEGACY_SECRET
        && read_secret("ENCRYPTION_KEY").is_none_or(|key| key.len() >= 32 && key != LEGACY_SECRET)
}

pub fn encrypt_ssh(private: &str) -> Result<String> {
    if !ssh_ready() {
        bail!(
            "SSH key storage requires a random BETTER_AUTH_SECRET and, if configured, ENCRYPTION_KEY of at least 32 bytes"
        );
    }
    if private.is_empty() || private.starts_with(PREFIX) {
        bail!("expected an unencrypted OpenSSH key");
    }
    // Variable backup exports may include the variable decryption keys.
    // Use the same separate secret store as two-factor credentials instead.
    Ok(format!("ssh:v1:{}", seal(private)))
}

pub fn decrypt_ssh(stored: &str) -> Result<String> {
    match stored.strip_prefix("ssh:v1:") {
        Some(ciphertext) => unseal(ciphertext),
        None => decrypt(stored),
    }
}

pub fn encrypt(value: &str) -> String {
    if value.is_empty() || value.starts_with(PREFIX) {
        return value.into();
    }
    let mut iv = [0u8; 12];
    rand::rng().fill_bytes(&mut iv);
    let cipher = Aes256Gcm::new(&KEYS.primary.into());
    let sealed = cipher
        .encrypt(&Nonce::from(iv), value.as_bytes())
        .expect("encrypting in memory cannot fail");
    // The TypeScript build stores the tag before the ciphertext; the aead crate appends it.
    let (text, tag) = sealed.split_at(sealed.len() - 16);
    format!("{PREFIX}{}", STANDARD.encode([&iv, tag, text].concat()))
}

pub fn decrypt(value: &str) -> Result<String> {
    let keys = [&[KEYS.primary], KEYS.fallbacks.as_slice()].concat();
    open(&keys, value)
}

fn open(keys: &[Key], value: &str) -> Result<String> {
    let Some(encoded) = value.strip_prefix(PREFIX) else {
        return Ok(value.into());
    };
    let payload = STANDARD.decode(encoded).context("invalid base64")?;
    if payload.len() < 28 {
        bail!("encrypted value is too short");
    }
    let iv: [u8; 12] = payload[..12].try_into()?;
    let sealed = [&payload[28..], &payload[12..28]].concat();
    for key in keys {
        let cipher = Aes256Gcm::new(key.into());
        if let Ok(text) = cipher.decrypt(&Nonce::from(iv), sealed.as_slice()) {
            return Ok(String::from_utf8(text)?);
        }
    }
    bail!("no key can decrypt the value")
}

/// The format in which better-auth stores two-factor secrets: hex of a nonce and the sealed text.
pub fn seal(value: &str) -> String {
    let mut nonce = [0u8; 24];
    rand::rng().fill_bytes(&mut nonce);
    let cipher = XChaCha20Poly1305::new(&Sha256::digest(AUTH_SECRET.as_bytes()));
    let sealed = cipher
        .encrypt(&XNonce::from(nonce), value.as_bytes())
        .expect("encrypting in memory cannot fail");
    hex::encode([&nonce[..], &sealed].concat())
}

pub fn unseal(value: &str) -> Result<String> {
    let bytes = hex::decode(value).context("invalid hex")?;
    let (nonce, sealed) = bytes
        .split_first_chunk::<24>()
        .context("sealed value is too short")?;
    let cipher = XChaCha20Poly1305::new(&Sha256::digest(AUTH_SECRET.as_bytes()));
    let text = cipher
        .decrypt(&XNonce::from(*nonce), sealed)
        .map_err(|_| anyhow::anyhow!("BETTER_AUTH_SECRET does not match the stored value"))?;
    Ok(String::from_utf8(text)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let sealed = encrypt("A=1\nB=বাংলা");
        assert!(sealed.starts_with(PREFIX));
        assert_eq!(decrypt(&sealed).unwrap(), "A=1\nB=বাংলা");
        assert_eq!(decrypt("plain").unwrap(), "plain");
        assert!(decrypt("enc:v1:AAAA").is_err());
    }

    #[test]
    fn exported_keys_read_what_was_saved() {
        let sealed = encrypt("x");
        let keys: Vec<Key> = read_keys(&export()).collect();
        assert_eq!(open(&keys, &sealed).unwrap(), "x");
        assert!(open(&[[1; 32]], &sealed).is_err());
    }

    #[test]
    fn reads_values_written_by_the_typescript_build() {
        // Made with encryptValue() from packages/server/src/lib/encryption.ts and its default secret.
        let sealed = include_str!("../tests/encrypted_by_node.txt").trim();
        assert_eq!(decrypt(sealed).unwrap(), "TOKEN=from-node\nX=1");
    }

    #[test]
    fn seals_like_better_auth() {
        // Made with symmetricEncrypt() from better-auth 1.6.23 and the default secret.
        let sealed = "c09bde5ec6e2698798b7c983e76c8cdfdd86a3d92013a9996aee1e2c0add7f7504a594a26af213c1cb24b4f275d821ce08b60959207780";
        assert_eq!(unseal(sealed).unwrap(), "[\"abcde-12345\"]");
        assert_eq!(unseal(&seal("x")).unwrap(), "x");
        assert!(unseal("00").is_err());
    }
}
