//! Changes to a Compose file that Docker cannot make by merging a second file into it.

use serde_json::{Map, Value, json};

pub const SHARED: &str = "dokploy-network";

#[derive(Default)]
pub struct Change {
    /// Appended to the names of services, volumes, networks, configs and secrets.
    pub suffix: Option<String>,
    /// Appended to the names of volumes only.
    pub volume_suffix: Option<String>,
    /// A network of its own that replaces the shared one.
    pub isolated: Option<String>,
    pub networks: Vec<Extra>,
    /// The service of every domain, with its labels unless the domain is turned off.
    pub domains: Vec<(String, Option<Map<String, Value>>)>,
    pub stack: bool,
    /// For the containers of every service.
    pub labels: Map<String, Value>,
}

/// More networks for one service.
pub struct Extra {
    pub service: String,
    pub names: Vec<String>,
    pub detach: bool,
}

/// Returns the changed file as JSON, which is valid YAML and leaves no doubt about types.
pub fn change(text: &str, c: &Change) -> Result<String, String> {
    let mut yaml: serde_yaml_ng::Value =
        serde_yaml_ng::from_str(text).map_err(|e| format!("The Compose file is not valid: {e}"))?;
    yaml.apply_merge()
        .map_err(|e| format!("The Compose file is not valid: {e}"))?;
    let mut doc = to_json(yaml)?;
    if !doc["services"].is_object() {
        return Err("The Compose file has no services.".into());
    }
    if let Some(suffix) = &c.suffix {
        rename_services(&mut doc, suffix);
        for kind in ["configs", "secrets"] {
            rename_files(&mut doc, kind, suffix);
        }
        rename_networks(&mut doc, suffix);
    }
    if let Some(suffix) = c.suffix.as_ref().or(c.volume_suffix.as_ref()) {
        rename_volumes(&mut doc, suffix);
    }
    for (name, service) in services(&mut doc) {
        let place = &mut service["labels"];
        to_map(place, "=", Value::String(String::new()));
        // Labels of an unknown form are left for Docker to complain about.
        if let Some(labels) = place.as_object_mut() {
            labels.extend(c.labels.clone());
            labels.insert("dokploy.service".into(), name.as_str().into());
        }
    }
    let mut used: Vec<&str> = Vec::new();
    if let Some(network) = &c.isolated {
        for (_, service) in services(&mut doc) {
            if service.get("network_mode").is_none() {
                join(service, network);
            }
        }
        doc["networks"][network] = json!({"name": network, "external": true});
    }
    for (name, labels) in &c.domains {
        let Some(service) = doc["services"].get_mut(name) else {
            return Err(format!(
                "The Compose file has no service named {name}, which a domain points to."
            ));
        };
        if service.get("network_mode").is_some() {
            return Err(format!(
                "The service {name} sets network_mode, so the web server cannot reach it. Remove its domain or that line."
            ));
        }
        if let Some(labels) = labels {
            let place = if c.stack {
                &mut service["deploy"]["labels"]
            } else {
                &mut service["labels"]
            };
            to_map(place, "=", Value::String(String::new()));
            place
                .as_object_mut()
                .ok_or_else(|| format!("The labels of {name} are not valid."))?
                .extend(labels.clone());
        }
        if c.isolated.is_none() {
            join(service, "default");
            join(service, SHARED);
            used.push(SHARED);
        }
    }
    for extra in &c.networks {
        let Some(service) = doc["services"].get_mut(&extra.service) else {
            return Err(format!(
                "The Compose file has no service named {}, which has extra networks.",
                extra.service
            ));
        };
        if service.get("network_mode").is_some() {
            return Err(format!(
                "The service {} sets network_mode, so it cannot join networks.",
                extra.service
            ));
        }
        join(service, "default");
        for name in &extra.names {
            join(service, name);
            used.push(name);
        }
        if extra.detach {
            for name in ["default", SHARED] {
                leave(service, name);
            }
            for labels in ["/labels", "/deploy/labels"] {
                if let Some(Value::Object(labels)) = service.pointer_mut(labels) {
                    labels.retain(|k, v| !(k.ends_with(".network") && v == SHARED));
                }
            }
        }
    }
    for name in used {
        doc["networks"][name] = json!({"name": name, "external": true});
    }
    Ok(format!("{doc:#}\n"))
}

fn to_json(yaml: serde_yaml_ng::Value) -> Result<Value, String> {
    use serde_yaml_ng::Value as Yaml;
    Ok(match yaml {
        Yaml::Null => Value::Null,
        Yaml::Bool(b) => b.into(),
        Yaml::Number(n) => match (n.as_i64(), n.as_u64(), n.as_f64()) {
            (Some(n), ..) => n.into(),
            (_, Some(n), _) => n.into(),
            (.., Some(f)) if f.is_finite() => f.into(),
            _ => n.to_string().into(),
        },
        Yaml::String(s) => s.into(),
        Yaml::Sequence(items) => items.into_iter().map(to_json).collect::<Result<_, _>>()?,
        Yaml::Mapping(map) => {
            let mut out = Map::new();
            for (key, value) in map {
                let key = match to_json(key)? {
                    Value::String(s) => s,
                    other => other.to_string(),
                };
                let value = match to_json(value)? {
                    // Docker reads file modes such as 0440 as octal numbers.
                    Value::String(s) if key == "mode" && s.starts_with('0') => {
                        let digits = s.trim_start_matches("0o");
                        i64::from_str_radix(digits, 8).map_or(Value::String(s), Value::from)
                    }
                    value => value,
                };
                out.insert(key, value);
            }
            out.into()
        }
        Yaml::Tagged(t) => {
            return Err(format!(
                "The Compose file uses {}, which does not work together with isolated networks, name suffixes, extra networks or an own command.",
                t.tag
            ));
        }
    })
}

fn services(doc: &mut Value) -> impl Iterator<Item = (&String, &mut Value)> {
    doc["services"]
        .as_object_mut()
        .into_iter()
        .flat_map(|s| s.iter_mut())
        .filter(|(_, v)| v.is_object())
}

/// Turns a list such as `["a=b"]` into a map, which Compose accepts in the same places.
fn to_map(value: &mut Value, separator: &str, missing: Value) {
    match value {
        Value::Null => *value = json!({}),
        Value::Array(items) => {
            let mut map = Map::new();
            for item in items.iter().filter_map(Value::as_str) {
                match item.split_once(separator) {
                    Some((k, v)) if !separator.is_empty() => map.insert(k.into(), v.into()),
                    _ => map.insert(item.into(), missing.clone()),
                };
            }
            *value = map.into();
        }
        _ => {}
    }
}

fn join(service: &mut Value, network: &str) {
    let networks = &mut service["networks"];
    to_map(networks, "", Value::Null);
    if let Some(map) = networks.as_object_mut() {
        map.entry(network).or_insert(Value::Null);
    }
}

fn leave(service: &mut Value, network: &str) {
    to_map(&mut service["networks"], "", Value::Null);
    if let Some(map) = service["networks"].as_object_mut() {
        map.remove(network);
    }
}

fn rename_keys(map: &mut Map<String, Value>, name: impl Fn(&str) -> String) {
    *map = std::mem::take(map)
        .into_iter()
        .map(|(k, v)| (name(&k), v))
        .collect();
}

/// Renames the entries of a top-level section and returns their old names. Things that exist
/// outside of the file keep the name under which Docker knows them.
fn rename_section(doc: &mut Value, section: &str, suffix: &str, keep: &[&str]) -> Vec<String> {
    let Some(map) = doc.get_mut(section).and_then(Value::as_object_mut) else {
        return Vec::new();
    };
    for (name, entry) in map.iter_mut() {
        if entry["external"] == true && entry["name"].is_null() {
            entry["name"] = name.as_str().into();
        }
        if entry
            .as_object()
            .is_some_and(|e| e.values().all(Value::is_null))
        {
            *entry = Value::Null;
        }
    }
    let old: Vec<String> = map
        .keys()
        .filter(|k| !keep.contains(&k.as_str()))
        .cloned()
        .collect();
    rename_keys(map, |k| {
        if keep.contains(&k) {
            k.into()
        } else {
            format!("{k}-{suffix}")
        }
    });
    old
}

fn rename_services(doc: &mut Value, suffix: &str) {
    let Some(map) = doc["services"].as_object_mut() else {
        return;
    };
    let old: Vec<String> = map.keys().cloned().collect();
    let new = |name: &str| {
        if old.iter().any(|o| o == name) {
            format!("{name}-{suffix}")
        } else {
            name.into()
        }
    };
    for service in map.values_mut().filter(|s| s.is_object()) {
        match &mut service["depends_on"] {
            Value::Array(list) => {
                for item in list {
                    *item = new(item.as_str().unwrap_or("")).into();
                }
            }
            Value::Object(map) => rename_keys(map, new),
            _ => {}
        }
        if let Some(name) = service["container_name"].as_str() {
            service["container_name"] = format!("{name}-{suffix}").into();
        }
        if let Some(links) = service["links"].as_array_mut() {
            for link in links {
                let text = link.as_str().unwrap_or("");
                let (name, alias) = text.split_once(':').unwrap_or((text, text));
                *link = format!("{}:{alias}", new(name)).into();
            }
        }
        if let Some(name) = service["extends"].as_str() {
            service["extends"] = new(name).into();
        } else if service["extends"].is_object()
            && service["extends"]["file"].is_null()
            && let Some(name) = service["extends"]["service"].as_str()
        {
            service["extends"] = json!({"service": new(name)});
        }
        if let Some(list) = service["volumes_from"].as_array_mut() {
            for item in list {
                let text = item.as_str().unwrap_or("");
                let (name, mode) = text.split_at(text.find(':').unwrap_or(text.len()));
                *item = format!("{}{mode}", new(name)).into();
            }
        }
        for key in ["network_mode", "ipc", "pid"] {
            if let Some(name) = service[key]
                .as_str()
                .and_then(|m| m.strip_prefix("service:"))
            {
                service[key] = format!("service:{}", new(name)).into();
            }
        }
        // Reading a missing key by index creates it.
        if let Some(map) = service.as_object_mut() {
            map.retain(|_, v| !v.is_null());
        }
    }
    let renamed = std::mem::take(map)
        .into_iter()
        .map(|(k, v)| (format!("{k}-{suffix}"), v))
        .collect();
    *map = renamed;
}

fn rename_volumes(doc: &mut Value, suffix: &str) {
    let old = rename_section(doc, "volumes", suffix, &[]);
    for (_, service) in services(doc) {
        let Some(volumes) = service.get_mut("volumes").and_then(Value::as_array_mut) else {
            continue;
        };
        for volume in volumes {
            if let Some(text) = volume.as_str() {
                let name = text.split([':', '/']).next().unwrap_or("");
                if text.contains(':') && old.iter().any(|o| o == name) {
                    *volume = format!("{name}-{suffix}{}", &text[name.len()..]).into();
                }
            } else if volume["type"] == "volume"
                && let Some(name) = volume["source"].as_str()
                && old.iter().any(|o| o == name)
            {
                volume["source"] = format!("{name}-{suffix}").into();
            }
        }
    }
}

fn rename_networks(doc: &mut Value, suffix: &str) {
    // The settings of the default network belong to that very name.
    let old = rename_section(doc, "networks", suffix, &[SHARED, "default"]);
    let new = |name: &str| {
        if old.iter().any(|o| o == name) {
            format!("{name}-{suffix}")
        } else {
            name.into()
        }
    };
    for (_, service) in services(doc) {
        match service.get_mut("networks") {
            Some(Value::Array(list)) => {
                for item in list {
                    *item = new(item.as_str().unwrap_or("")).into();
                }
            }
            Some(Value::Object(map)) => rename_keys(map, new),
            _ => {}
        }
    }
}

/// Renames configs or secrets. The files inside the containers keep their names.
fn rename_files(doc: &mut Value, kind: &str, suffix: &str) {
    let old = rename_section(doc, kind, suffix, &[]);
    let change = |list: &mut Vec<Value>| {
        for item in list {
            let name = item.as_str().or(item["source"].as_str()).unwrap_or("");
            let name = name.to_string();
            if !old.contains(&name) {
                continue;
            }
            if !item.is_object() {
                *item = json!({});
            }
            item["source"] = format!("{name}-{suffix}").into();
            if item["target"].is_null() {
                let target = if kind == "configs" {
                    format!("/{name}")
                } else {
                    name
                };
                item["target"] = target.into();
            }
        }
    };
    for (_, service) in services(doc) {
        if let Some(list) = service.get_mut(kind).and_then(Value::as_array_mut) {
            change(list);
        }
        if let Some(Value::Array(list)) = service.pointer_mut(&format!("/build/{kind}")) {
            change(list);
        }
    }
}

/// Checks a command that replaces `docker compose ... up` and quotes it for the shell.
pub fn command_line(text: &str) -> Result<String, String> {
    let text = text.trim();
    let text = text.strip_prefix("docker ").unwrap_or(text);
    if text.contains([
        ';', '|', '`', '$', '(', ')', '{', '}', '<', '>', '\n', '\r', '\\', '\'',
    ]) {
        return Err(
            "The command must be a single line without ; | ` $ ( ) { } < > \\ or single quotes."
                .into(),
        );
    }
    let mut parts = vec![vec![]];
    let (mut word, mut quoted, mut open) = (String::new(), false, false);
    for c in text.chars().chain([' ']) {
        match c {
            '"' => (quoted, open) = (true, !open),
            c if c.is_whitespace() && !open => {
                if word == "&&" && !quoted {
                    parts.push(vec![]);
                } else if word.contains('&') && !quoted {
                    return Err("Join commands with && and spaces around it.".into());
                } else if quoted || !word.is_empty() {
                    parts.last_mut().expect("never empty").push(word.clone());
                }
                word.clear();
                quoted = false;
            }
            c => word.push(c),
        }
    }
    if open {
        return Err("The command has a quotation mark without its partner.".into());
    }
    let mut commands = Vec::new();
    for (i, words) in parts.iter().enumerate() {
        let words = match words.first().map(String::as_str) {
            Some("docker") if i > 0 => &words[1..],
            Some("compose" | "stack") if i == 0 => &words[..],
            _ => &[],
        };
        let allowed = words
            .first()
            .is_some_and(|w| w == "compose" || (w == "stack" && i == 0));
        if !allowed {
            return Err(
                "The command must start with \"compose\" or \"stack\", and every command after && with \"docker compose\"."
                    .into(),
            );
        }
        let words: Vec<String> = words.iter().map(|w| crate::util::quote(w)).collect();
        commands.push(format!("docker {}", words.join(" ")));
    }
    Ok(commands.join(" && "))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = r#"
x-base: &base
  restart: always
  environment: {DAY: 2020-01-01, YES: yes, ZERO: "007", N: 5}
services:
  web:
    <<: *base
    image: nginx
    container_name: site
    depends_on: [db]
    links: [db, "db:sql"]
    labels: ["a=b=c", flag]
    ports: ["8080:80", 22:22]
    volumes: ["data:/data:ro", "./x:/x", "/abs:/abs", "data/sub:/s", {type: volume, source: data, target: /d}]
    networks: [front, dokploy-network]
    configs: [conf]
    secrets: [{source: key, mode: 0440}]
  db:
    image: postgres
    network_mode: "service:web"
    volumes_from: ["web:ro", "container:other"]
    volumes: [old:/old]
volumes: {data: , old: {external: true}}
networks: {front: {driver: bridge}, dokploy-network: {external: true}}
configs: {conf: {file: ./c}}
secrets: {key: {file: ./k}}
"#;

    fn run(c: &Change) -> Value {
        serde_json::from_str(&change(FILE, c).unwrap()).unwrap()
    }

    #[test]
    fn a_suffix_reaches_every_reference() {
        let d = run(&Change {
            suffix: Some("x1".into()),
            ..Change::default()
        });
        let web = &d["services"]["web-x1"];
        assert_eq!(web["container_name"], "site-x1");
        assert_eq!(web["depends_on"], json!(["db-x1"]));
        assert_eq!(web["links"], json!(["db-x1:db", "db-x1:sql"]));
        assert_eq!(
            web["volumes"],
            json!(["data-x1:/data:ro", "./x:/x", "/abs:/abs", "data-x1/sub:/s",
                {"type": "volume", "source": "data-x1", "target": "/d"}])
        );
        assert_eq!(web["networks"], json!(["front-x1", SHARED]));
        assert_eq!(
            web["configs"],
            json!([{"source": "conf-x1", "target": "/conf"}])
        );
        assert_eq!(
            web["secrets"],
            json!([{"source": "key-x1", "target": "key", "mode": 0o440}])
        );
        assert_eq!(
            web["environment"],
            json!({"DAY": "2020-01-01", "YES": "yes", "ZERO": "007", "N": 5})
        );
        assert_eq!(web["ports"], json!(["8080:80", "22:22"]));
        let db = &d["services"]["db-x1"];
        assert_eq!(db["network_mode"], "service:web-x1");
        assert_eq!(db["volumes_from"], json!(["web-x1:ro", "container:other"]));
        assert_eq!(
            d["volumes"],
            json!({"data-x1": null, "old-x1": {"external": true, "name": "old"}})
        );
        assert_eq!(
            d["networks"],
            json!({"front-x1": {"driver": "bridge"}, SHARED: {"external": true, "name": SHARED}})
        );
    }

    #[test]
    fn isolation_adds_only_its_own_network() {
        let labels = Map::from_iter([("traefik.enable".to_string(), json!("true"))]);
        let d = run(&Change {
            isolated: Some("shop".into()),
            volume_suffix: Some("shop".into()),
            domains: vec![("web".into(), Some(labels))],
            ..Change::default()
        });
        let web = &d["services"]["web"];
        assert_eq!(
            web["networks"],
            json!({"front": null, SHARED: null, "shop": null})
        );
        assert_eq!(
            web["labels"],
            json!({"a": "b=c", "dokploy.service": "web", "flag": "", "traefik.enable": "true"})
        );
        assert!(d["services"]["db"]["networks"].is_null());
        assert_eq!(
            d["networks"]["shop"],
            json!({"name": "shop", "external": true})
        );
        assert!(d["volumes"].get("data-shop").is_some());
    }

    #[test]
    fn services_leave_the_shared_network() {
        let d = run(&Change {
            networks: vec![Extra {
                service: "web".into(),
                names: vec!["private".into()],
                detach: true,
            }],
            ..Change::default()
        });
        assert_eq!(
            d["services"]["web"]["networks"],
            json!({"front": null, "private": null})
        );
        assert_eq!(
            d["networks"]["private"],
            json!({"name": "private", "external": true})
        );
        let unknown = Change {
            domains: vec![("nope".into(), None)],
            ..Change::default()
        };
        assert!(change(FILE, &unknown).unwrap_err().contains("nope"));
        assert!(change("services: {a: {ports: !reset []}}", &Change::default()).is_err());
        assert!(change("- 1", &Change::default()).is_err());
    }

    #[test]
    fn commands_cannot_leave_docker() {
        let ok = |c: &str, want: &str| assert_eq!(command_line(c).as_deref(), Ok(want), "{c}");
        ok(
            "compose -f \"a b.yml\" up -d",
            "docker 'compose' '-f' 'a b.yml' 'up' '-d'",
        );
        ok(
            "docker compose pull && docker compose up *",
            "docker 'compose' 'pull' && docker 'compose' 'up' '*'",
        );
        ok(
            "stack deploy -c a.yml x",
            "docker 'stack' 'deploy' '-c' 'a.yml' 'x'",
        );
        for wrong in [
            "",
            "run -v /:/x a",
            "compose up; id",
            "compose up & id",
            "compose up && id",
            "compose up && docker run x",
            "compose up &&",
            "compose $(id)",
            "compose \"up",
            "compose up\nid",
            "docker docker compose",
        ] {
            assert!(command_line(wrong).is_err(), "{wrong}");
        }
    }
}
