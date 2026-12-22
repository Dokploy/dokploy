use rand::RngExt;

pub fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

pub fn random(len: usize) -> String {
    const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let mut rng = rand::rng();
    (0..len)
        .map(|_| ALPHABET[rng.random_range(0..ALPHABET.len())] as char)
        .collect()
}

/// The TypeScript build stores several timestamps as ISO text.
pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn app_name(name: &str) -> String {
    let slug: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let slug = slug
        .split('-')
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let slug: String = slug.chars().take(40).collect();
    let slug = slug.trim_matches('-');
    let prefix = if slug.starts_with(|c: char| c.is_ascii_alphabetic()) {
        slug.to_string()
    } else {
        format!("app-{slug}").trim_end_matches('-').to_string()
    };
    format!("{prefix}-{}", random(6).to_lowercase())
}

fn matches(s: &str, max: usize, first: fn(char) -> bool, extra: &str) -> bool {
    s.len() <= max
        && s.starts_with(first)
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

fn alnum(c: char) -> bool {
    c.is_ascii_alphanumeric()
}

pub fn is_package(s: &str) -> bool {
    matches(s, 128, alnum, "+._:-")
}

pub fn is_unit(s: &str) -> bool {
    matches(s, 256, alnum, "@._:\\-")
}

pub fn is_docker_name(s: &str) -> bool {
    matches(s, 255, alnum, "_.-")
}

pub fn is_image_ref(s: &str) -> bool {
    matches(s, 300, alnum, "_.-/:@")
}

pub fn is_identifier(s: &str) -> bool {
    matches(s, 63, |c| c.is_ascii_alphabetic(), "_")
}

pub fn is_host(s: &str) -> bool {
    s.parse::<std::net::IpAddr>().is_ok() || matches(s, 253, alnum, ".-")
}

pub fn is_username(s: &str) -> bool {
    matches(s, 32, |c| c.is_ascii_alphabetic() || c == '_', "_.-")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoting_survives_a_shell() {
        let nasty = "a'b; $(touch /tmp/x) `id` \"q\" \\ \n end";
        let out = std::process::Command::new("sh")
            .arg("-c")
            .arg(format!("printf %s {}", quote(nasty)))
            .output()
            .unwrap();
        assert_eq!(String::from_utf8(out.stdout).unwrap(), nasty);
    }

    #[test]
    fn validators_reject_flags_and_shell_syntax() {
        for bad in ["", "-rf", "a b", "a;b", "$(x)", "a\nb"] {
            assert!(!is_package(bad), "{bad:?}");
            assert!(!is_unit(bad), "{bad:?}");
            assert!(!is_docker_name(bad), "{bad:?}");
            assert!(!is_image_ref(bad), "{bad:?}");
            assert!(!is_host(bad), "{bad:?}");
        }
        assert!(is_package("libstdc++6"));
        assert!(is_image_ref("ghcr.io/acme/app:1.2"));
        assert!(is_host("2001:db8::1"));
    }

    #[test]
    fn app_names_are_valid_service_names() {
        for name in ["My DB", "123", "ডাটাবেস", "--"] {
            let generated = app_name(name);
            assert!(is_docker_name(&generated), "{generated}");
            assert!(generated.starts_with(|c: char| c.is_ascii_alphabetic()));
        }
    }
}
