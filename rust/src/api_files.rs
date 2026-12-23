//! Operations of the public API that take a file, as a multipart form instead of JSON.

use std::time::Duration;

use axum::Json;
use axum::extract::{Multipart, State};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

use crate::api::{self, Operation, post};
use crate::error::{AppResult, bad};
use crate::uploads::{self, Received};
use crate::{App, files};

pub const OPERATIONS: &[Operation] = &[
    post(
        "application.dropDeployment",
        "/applications/{id}/upload",
        "applicationId! zip! dropBuildPath",
        "Deploy the code in a zip file",
    ),
    post(
        "docker.uploadFileToContainer",
        "/servers/{id}/docker",
        "containerId! file! destinationPath! serverId",
        "Put a file into a container",
    ),
];

/// The field with the file, if an operation takes one.
pub fn file_field(operation: &str) -> Option<&'static str> {
    match operation {
        "application.dropDeployment" => Some("zip"),
        "docker.uploadFileToContainer" => Some("file"),
        _ => None,
    }
}

async fn receive(form: &mut Multipart, field: &str, known: &[&str]) -> AppResult<Received> {
    let received = uploads::collect(form, field).await?;
    let mut names = received.fields.keys();
    if let Some(name) = names.find(|n| !known.contains(&n.as_str())) {
        return bad(format!(
            "This version does not support the field {name} here."
        ));
    }
    if received.file.is_none() {
        return bad(format!("{field} is required and must be a file."));
    }
    Ok(received)
}

async fn answer(result: AppResult<Value>, mut form: Multipart) -> Response {
    match result {
        Ok(value) => Json(value).into_response(),
        Err(e) => {
            // A client that is still sending would see a broken connection instead of the message.
            let rest = async { while let Ok(Some(_)) = form.next_field().await {} };
            let _ = tokio::time::timeout(Duration::from_secs(60), rest).await;
            api::refusal(e)
        }
    }
}

pub async fn deploy(State(app): State<App>, headers: HeaderMap, mut form: Multipart) -> Response {
    let actor = match api::actor(&app, &headers).await {
        Ok(actor) => actor,
        Err(answer) => return answer,
    };
    let result = async {
        let known = ["applicationId", "dropBuildPath"];
        let mut form = receive(&mut form, "zip", &known).await?;
        let id = form.fields.remove("applicationId").unwrap_or_default();
        actor.check(false, "/applications/{id}/upload", &id)?;
        let folder = form.fields.remove("dropBuildPath").unwrap_or_default();
        let job = uploads::deploy(&app, &actor, &id, &folder, form.file).await?;
        Ok(api::job(Some(job)))
    }
    .await;
    answer(result, form).await
}

pub async fn to_container(
    State(app): State<App>,
    headers: HeaderMap,
    mut form: Multipart,
) -> Response {
    let actor = match api::actor(&app, &headers).await {
        Ok(actor) => actor,
        Err(answer) => return answer,
    };
    let result = async {
        let known = ["containerId", "destinationPath", "serverId"];
        let form = receive(&mut form, "file", &known).await?;
        let field = |name: &str| form.fields.get(name).map_or("", String::as_str);
        for name in ["containerId", "destinationPath"] {
            if field(name).is_empty() {
                return bad(format!("{name} is required."));
            }
        }
        let server = match field("serverId") {
            "" => "local",
            id => id,
        };
        actor.check(false, "/servers/{id}/docker", server)?;
        let (container, to) = (field("containerId"), field("destinationPath"));
        let file = form.file.as_ref().map(|f| f.0.clone()).unwrap_or_default();
        files::put(&app, &actor, server, container, to, &form.file_name, file).await?;
        Ok(json!({"success": true}))
    }
    .await;
    answer(result, form).await
}
