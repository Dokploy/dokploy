//! Swarm settings in the public API, written the way Docker writes them.

use super::*;
use crate::api::Input as Fields;

pub const COLUMNS: [&str; 11] = [
    "healthCheckSwarm",
    "restartPolicySwarm",
    "stopGracePeriodSwarm",
    "updateConfigSwarm",
    "rollbackConfigSwarm",
    "modeSwarm",
    "placementSwarm",
    "endpointSpecSwarm",
    "networkSwarm",
    "labelsSwarm",
    "ulimitsSwarm",
];

/// The form as the page would show it for these columns.
fn filled(row: &Value) -> Input {
    let mut form = Input::new();
    let mut set = |name: &str, value: String| {
        form.insert(name.into(), value);
    };
    let whole = |v: &Value| v.as_f64().map(|v| v.to_string()).unwrap_or_default();
    let time = |v: &Value| show_seconds(v).unwrap_or_default();
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let health = &row["healthCheckSwarm"];
    set("health", show_test(&health["Test"]));
    set("health_interval", time(&health["Interval"]));
    set("health_timeout", time(&health["Timeout"]));
    set("health_start", time(&health["StartPeriod"]));
    set("health_retries", whole(&health["Retries"]));
    let restart = &row["restartPolicySwarm"];
    set("restart", text(&restart["Condition"]));
    set("restart_delay", time(&restart["Delay"]));
    set("restart_attempts", whole(&restart["MaxAttempts"]));
    set("restart_window", time(&restart["Window"]));
    set("grace", time(&row["stopGracePeriodSwarm"]));
    for (key, column) in [
        ("update", "updateConfigSwarm"),
        ("rollback", "rollbackConfigSwarm"),
    ] {
        let u = &row[column];
        set(&format!("{key}_order"), text(&u["Order"]));
        set(&format!("{key}_parallelism"), whole(&u["Parallelism"]));
        set(&format!("{key}_delay"), time(&u["Delay"]));
        set(&format!("{key}_failure"), text(&u["FailureAction"]));
        set(&format!("{key}_monitor"), time(&u["Monitor"]));
        set(&format!("{key}_ratio"), whole(&u["MaxFailureRatio"]));
    }
    let place = &row["placementSwarm"];
    set("constraints", lines(&place["Constraints"], text));
    set(
        "spread",
        lines(&place["Preferences"], |v| {
            text(&v["Spread"]["SpreadDescriptor"])
        }),
    );
    set(
        "platforms",
        lines(&place["Platforms"], |v| {
            format!("{}/{}", text(&v["OS"]), text(&v["Architecture"]))
        }),
    );
    set("max_per_node", whole(&place["MaxReplicas"]));
    set("mode", mode_name(&row["modeSwarm"]).into());
    let endpoint = &row["endpointSpecSwarm"];
    set("endpoint", text(&endpoint["Mode"]));
    set("ports", lines(&endpoint["Ports"], show_port));
    set("networks", lines(&row["networkSwarm"], show_network));
    set("labels", show_labels(&row["labelsSwarm"]));
    set(
        "ulimits",
        lines(&row["ulimitsSwarm"], |u| {
            format!("{}={}:{}", text(&u["Name"]), u["Soft"], u["Hard"])
        }),
    );
    form
}

/// Whether everything in `wanted` made it through the form, which knows most settings but not all.
fn keeps(wanted: &Value, saved: &Value) -> bool {
    match (wanted, saved) {
        (Value::Object(w), Value::Object(s)) => w
            .iter()
            .all(|(k, v)| keeps(v, s.get(k).unwrap_or(&Value::Null))),
        (Value::Object(w), Value::Null) => w.values().all(|v| keeps(v, &Value::Null)),
        (Value::Array(w), Value::Null) => w.is_empty(),
        (Value::Array(w), Value::Array(s)) => {
            w.len() == s.len() && w.iter().zip(s).all(|(w, s)| keeps(w, s))
        }
        (Value::Number(w), Value::Number(s)) => w.as_f64() == s.as_f64(),
        (w, s) => w == s,
    }
}

/// The columns to save for the fields that the caller gave.
fn changed(i: &Fields, row: &Value, known: &[String], stateful: bool) -> AppResult<Value> {
    let mut new = row.clone();
    let given: Vec<&str> = COLUMNS.into_iter().filter(|c| i.has(c)).collect();
    for column in &given {
        // The page of the TypeScript build sends some of these as text.
        new[*column] = match i.object(column) {
            Value::String(s) if s.trim().is_empty() => Value::Null,
            Value::String(s) => match serde_json::from_str(&s) {
                Ok(value) => value,
                Err(_) => return bad(format!("{column} is not valid.")),
            },
            other => other,
        };
    }
    if given.contains(&"modeSwarm") && mode_name(&new["modeSwarm"]) == "saved" {
        return bad(
            "modeSwarm must be null or {\"Global\": {}}. Set the number of copies with replicas.",
        );
    }
    let mut columns = read(&filled(&new), row, known, stateful)?;
    for column in &given {
        if !keeps(&new[*column], &columns[*column]) {
            return bad(format!(
                "{column} has a setting that this version does not support, or one that is not valid."
            ));
        }
    }
    if let Some(columns) = columns.as_object_mut() {
        columns.retain(|name, _| given.contains(&name.as_str()));
    }
    Ok(columns)
}

pub async fn save_given(
    app: &App,
    actor: &Actor,
    table: &'static str,
    id: &str,
    i: &Fields,
) -> AppResult<()> {
    if !COLUMNS.iter().any(|c| i.has(c)) {
        return Ok(());
    }
    let s = swarm::load(app, actor, table, id).await?;
    let known = known_networks(app, &s).await?;
    let columns = changed(i, &s.row, &known, table != "application")?;
    swarm::update(app, table, id, &columns).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result(fields: Value) -> AppResult<Value> {
        let fields: Fields = serde_json::from_value(fields).unwrap();
        let row = json!({"ulimitsSwarm": null, "labelsSwarm": {"a": "b"}});
        changed(&fields, &row, &[SHARED.into()], false)
    }

    #[test]
    fn docker_settings_pass_unchanged() {
        let given = json!({
            "healthCheckSwarm": {"Test": ["CMD", "curl", "-f", "http://localhost"], "Interval": 1_500_000_000i64, "Retries": 3},
            "updateConfigSwarm": {"Parallelism": 2, "Order": "stop-first", "MaxFailureRatio": 0.25},
            "placementSwarm": {"Constraints": ["node.role==worker"], "Platforms": [{"OS": "linux", "Architecture": "arm64"}]},
            "endpointSpecSwarm": {"Mode": "vip", "Ports": [{"Protocol": "udp", "TargetPort": 80, "PublishedPort": 8080, "PublishMode": "ingress"}]},
            "networkSwarm": [{"Target": SHARED, "Aliases": ["api"]}],
            "ulimitsSwarm": [{"Name": "nofile", "Soft": 1024, "Hard": -1}],
            "stopGracePeriodSwarm": 30_000_000_000i64,
            "modeSwarm": {"Global": {}},
        });
        assert_eq!(result(given.clone()).unwrap(), given);
    }

    #[test]
    fn only_given_settings_change() {
        assert_eq!(
            result(json!({"labelsSwarm": null})).unwrap(),
            json!({"labelsSwarm": null})
        );
        assert_eq!(result(json!({})).unwrap(), json!({}));
    }

    #[test]
    fn unknown_settings_are_refused() {
        for given in [
            json!({"healthCheckSwarm": {"Test": ["CMD-SHELL", "x"], "StartInterval": 5}}),
            json!({"placementSwarm": {"Constraint": ["a==b"]}}),
            json!({"labelsSwarm": {"a": "b\nc=d"}}),
            json!({"modeSwarm": {"ReplicatedJob": {}}}),
            json!({"networkSwarm": [{"Target": "other"}]}),
            json!({"healthCheckSwarm": "{"}),
            json!({"labelsSwarm": "text"}),
        ] {
            assert!(result(given.clone()).is_err(), "{given}");
        }
    }
}
