//! Files of containers and volumes in the public API.

use serde_json::{Value, json};

use super::*;
use crate::api::{self, Operation, done, get, post};

const ROUTE: &str = "/servers/{id}/files";

pub const OPERATIONS: &[Operation] = &[
    get(
        "docker.listContainerFiles",
        ROUTE,
        "containerId! path! serverId",
        "Files in a folder of a container",
    ),
    get(
        "docker.readContainerFile",
        ROUTE,
        "containerId! path! serverId",
        "A file of a container up to 512 KB, in Base64",
    ),
    post(
        "docker.writeContainerFile",
        ROUTE,
        "containerId! path! content serverId",
        "Write a text file in a container",
    ),
    post(
        "docker.deleteContainerFile",
        ROUTE,
        "containerId! path! serverId",
        "Delete a file or folder of a container",
    ),
    get(
        "dockerVolume.listVolumeFiles",
        ROUTE,
        "volumeName! path serverId",
        "Files in a folder of a volume",
    ),
    get(
        "dockerVolume.readVolumeFile",
        ROUTE,
        "volumeName! path! serverId",
        "A file of a volume up to 512 KB, in Base64",
    ),
    post(
        "dockerVolume.writeVolumeFile",
        ROUTE,
        "volumeName! path! content serverId",
        "Write a text file in a volume",
    ),
    post(
        "dockerVolume.deleteVolumeFile",
        ROUTE,
        "volumeName! path! serverId",
        "Delete a file or folder of a volume",
    ),
];

/// The place of a path inside a volume. A link in the volume must not lead out of it.
async fn in_volume(place: &mut Place, volume: &str) -> AppResult<()> {
    if !is_docker_name(volume) {
        return bad("That is not a valid volume.");
    }
    let script = format!(
        "root=$(docker volume inspect -f '{{{{.Mountpoint}}}}' {}) && root=$(readlink -f \"$root\") || exit 1
folder=$(readlink -f \"$root\"{}) || {{ echo 'There is nothing at this path.' >&2; exit 1; }}
case \"$folder/\" in \"$root\"/*) printf '%s' \"$folder\" ;; *) echo 'This path leads out of the volume.' >&2; exit 1 ;; esac",
        quote(volume),
        quote(parent(&place.path))
    );
    let name = base_name(&place.path).to_string();
    let folder = place.run(&script, Input::None).await?;
    if folder.is_empty() {
        return Err(AppError::NotFound);
    }
    place.path = match name.as_str() {
        "" => folder,
        name => join(&folder, name),
    };
    let link = format!("[ ! -L {} ]", quote(&place.path));
    if place.run(&link, Input::None).await.is_err() {
        return bad("Links inside a volume cannot be opened here.");
    }
    Ok(())
}

pub async fn run(
    app: App,
    actor: Actor,
    action: &str,
    id: String,
    i: api::Input,
) -> AppResult<Value> {
    let volume = action.contains("Volume");
    let at = At {
        container: if volume { String::new() } else { id.clone() },
        path: i.text("path"),
    };
    let mut place = Place::open(&app, &actor, &i.server(), &at).await?;
    let top = place.path == "/";
    if volume {
        in_volume(&mut place, &id).await?;
    }
    if action.starts_with("write") {
        let content = i.text("content");
        if content.len() as u64 > EDIT_LIMIT {
            return bad("The file is too large. The limit is 512 KB.");
        }
        let script = format!(
            "set -e
p={}
[ ! -L \"$p\" ] || p=$(readlink -f \"$p\")
[ ! -d \"$p\" ] || {{ echo 'This is a folder.' >&2; exit 1; }}
t=$(mktemp \"$p.XXXXXX\"); trap 'rm -f \"$t\"' EXIT
if [ -e \"$p\" ]; then cp -p \"$p\" \"$t\"; else chmod 644 \"$t\"; chown \"$(stat -c %u:%g \"$(dirname \"$p\")\")\" \"$t\"; fi
cat >\"$t\"
[ \"$(wc -c <\"$t\")\" -eq {} ] || {{ echo 'The content did not arrive completely. Nothing was changed.' >&2; exit 1; }}
{REPLACE}",
            quote(&place.path),
            content.len()
        );
        place.run(&script, Input::Data(content.as_bytes())).await?;
        return Ok(done());
    }
    if action.starts_with("delete") {
        // In a volume the first level holds ordinary files, not the folders of a system.
        if top || (!volume && is_protected(&place.path)) {
            return bad("Folders at the top level cannot be deleted here.");
        }
        let script = format!("rm -rf {}", quote(&place.path));
        place.run(&script, Input::None).await?;
        return Ok(done());
    }
    let (_, shown) = inspect(&place).await?;
    match (action.starts_with("list"), shown) {
        (true, Shown::Folder(list)) => Ok(list
            .iter()
            .map(|e| {
                json!({
                    "name": e.name, "isDirectory": e.kind == FOLDER, "size": e.size, "mode": e.mode,
                    "owner": e.owner, "modified": e.modified,
                })
            })
            .collect()),
        (false, Shown::File(Some(content))) => {
            Ok(json!({"content": STANDARD.encode(content), "truncated": false}))
        }
        (false, Shown::File(None)) => bad("The file is too large. The limit is 512 KB."),
        (true, _) => bad("This is not a folder."),
        (false, _) => bad("This is not a file."),
    }
}
