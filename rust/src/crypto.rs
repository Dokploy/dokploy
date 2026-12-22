use std::sync::LazyLock;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{Context, Result, bail};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use hmac::{Hmac, Mac};
use rand::Rng;
use sha2::Sha256;

const PREFIX: &str = "enc:v1:";
const LEGACY_SECRET: &str = "better-auth-secret-123456789";
const RESTORED_KEYS: &str = "/etc/dokploy/encryption.key";

type Key = [u8; 32];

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

static KEYS: LazyLock<Keys> = LazyLock::new(|| {
    let auth = read_secret("BETTER_AUTH_SECRET").unwrap_or_else(|| {
        tracing::warn!(
            "BETTER_AUTH_SECRET is not set. Stored variables are encrypted with a publicly known key."
        );
        LEGACY_SECRET.into()
    });
    let encryption = read_secret("ENCRYPTION_KEY");
    let primary = derive(encryption.as_deref().unwrap_or(&auth));
    let mut fallbacks = vec![derive(&auth), derive(LEGACY_SECRET)];
    // Left there when a backup made on another server was restored with its key.
    if let Ok(text) = std::fs::read_to_string(RESTORED_KEYS) {
        fallbacks.extend(
            text.lines()
                .filter_map(|l| Key::try_from(hex::decode(l.trim()).ok()?).ok()),
        );
    }
    Keys { primary, fallbacks }
});

/// Reads the secrets now, so a bad configuration stops the program at startup.
pub fn init() {
    LazyLock::force(&KEYS);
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
    let Some(encoded) = value.strip_prefix(PREFIX) else {
        return Ok(value.into());
    };
    let payload = STANDARD.decode(encoded).context("invalid base64")?;
    if payload.len() < 28 {
        bail!("encrypted value is too short");
    }
    let iv: [u8; 12] = payload[..12].try_into()?;
    let sealed = [&payload[28..], &payload[12..28]].concat();
    for key in std::iter::once(&KEYS.primary).chain(&KEYS.fallbacks) {
        let cipher = Aes256Gcm::new(key.into());
        if let Ok(text) = cipher.decrypt(&Nonce::from(iv), sealed.as_slice()) {
            return Ok(String::from_utf8(text)?);
        }
    }
    bail!("no key can decrypt the value")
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
    fn reads_values_written_by_the_typescript_build() {
        // Made with encryptValue() from packages/server/src/lib/encryption.ts and its default secret.
        let sealed = include_str!("../tests/encrypted_by_node.txt").trim();
        assert_eq!(decrypt(sealed).unwrap(), "TOKEN=from-node\nX=1");
    }
}
