use std::fmt::Write;

use regex::Regex;
use serde_json::Value;

use super::{PORT, Recipe, Repo, USER, first, json, run_with_env, words};
use crate::util::quote;

const DEFAULT: u32 = 24;
/// Node.js takes half of the memory at most, which is too little to build on a small server even if
/// it has swap.
const HEAP: &str = r#"export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=$(awk '/^(MemTotal|SwapTotal)/ { t += $2 } END { m = int(t / 1024 * 0.7); print m > 4096 ? 4096 : m < 512 ? 512 : m }' /proc/meminfo)}"; "#;

struct Manager {
    name: &'static str,
    setup: String,
    install: String,
    cache: &'static str,
    /// Leaves only what is needed to run.
    prune: &'static str,
}

fn version(repo: &Repo, package: &Value) -> u32 {
    let wanted = [
        repo.files.text(".nvmrc"),
        repo.files.text(".node-version"),
        repo.all.text(".nvmrc"),
        repo.all.text(".node-version"),
        package["engines"]["node"].as_str().unwrap_or(""),
    ]
    .into_iter()
    .map(str::trim)
    .find(|v| v.chars().any(|c| c.is_ascii_digit()))
    .unwrap_or("");
    let majors: Vec<u32> = Regex::new(r"(?:^|[^.\d])v?(\d{1,2})(?:$|[^\d])")
        .unwrap()
        .captures_iter(wanted)
        .filter_map(|c| c[1].parse().ok())
        .collect();
    let Some(&least) = majors.iter().max() else {
        return DEFAULT;
    };
    let open = wanted.contains(">=") && !wanted.contains('<');
    if open || wanted.contains('>') && least > DEFAULT {
        return least.max(DEFAULT);
    }
    if wanted.contains('<') && majors.len() > 1 {
        return majors[0].max(least.saturating_sub(1)).min(least);
    }
    least
}

fn manager(repo: &Repo, root: &str, package: &Value) -> Manager {
    let files = if root.is_empty() {
        repo.all
    } else {
        &repo.files
    };
    let top = files.json("package.json");
    let wanted = [&top, package]
        .into_iter()
        .find_map(|p| p["packageManager"].as_str())
        .unwrap_or("");
    let (tool, pinned) = wanted.split_once('@').unwrap_or(("", ""));
    let pinned = pinned.split('+').next().unwrap_or("");
    let pinned = Some(pinned).filter(|v| {
        !v.is_empty()
            && v.chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
    });
    let has = |name| files.has(name);
    if has("pnpm-lock.yaml") || tool == "pnpm" {
        let lock = first(r"lockfileVersion: *'?(\d+)", files.text("pnpm-lock.yaml"));
        let version = match (pinned.filter(|_| tool == "pnpm"), lock.as_deref()) {
            (Some(version), _) => version,
            (_, Some("5")) => "7",
            (_, Some("6")) => "8",
            _ => "10",
        };
        return Manager {
            name: "pnpm",
            setup: format!("RUN npm i -g --silent pnpm@{version}\n"),
            install: "pnpm install --frozen-lockfile || pnpm install --no-frozen-lockfile".into(),
            cache: "/root/.local/share/pnpm/store",
            prune: "CI=true pnpm prune --prod",
        };
    }
    if has("bun.lock") || has("bun.lockb") || tool == "bun" {
        let version = pinned.filter(|_| tool == "bun").unwrap_or("1");
        return Manager {
            name: "bun",
            setup: format!(
                "COPY --from=oven/bun:{version}-slim /usr/local/bin/bun /usr/local/bin/bun\nRUN ln -s bun /usr/local/bin/bunx\n"
            ),
            install: "bun install --frozen-lockfile || bun install".into(),
            cache: "/root/.bun/install/cache",
            prune: "rm -rf node_modules && bun install --production",
        };
    }
    if has("yarn.lock") || tool == "yarn" {
        let modern = has(".yarnrc.yml") || pinned.is_some_and(|v| !v.starts_with('1'));
        return if modern {
            let prepare = if pinned.is_some() || !has(".yarnrc.yml") {
                ""
            } else {
                " && corepack prepare yarn@stable --activate"
            };
            Manager {
                name: "yarn",
                setup: format!(
                    "ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0\nRUN npm i -g --silent --force corepack && corepack enable{prepare}\n"
                ),
                install: "yarn install --immutable || yarn install".into(),
                cache: "/root/.yarn/berry/cache",
                prune: "",
            }
        } else {
            Manager {
                name: "yarn",
                setup: "RUN command -v yarn >/dev/null || npm i -g --silent yarn@1\n".into(),
                install: "yarn install --frozen-lockfile || yarn install".into(),
                cache: "/usr/local/share/.cache/yarn",
                prune: "yarn install --production --ignore-scripts --prefer-offline",
            }
        };
    }
    let locked = has("package-lock.json") || has("npm-shrinkwrap.json");
    let install =
        "npm install --no-audit --no-fund || npm install --no-audit --no-fund --legacy-peer-deps";
    Manager {
        name: "npm",
        setup: String::new(),
        install: match locked {
            true => format!("npm ci --no-audit --no-fund || {install}"),
            false => install.into(),
        },
        cache: "/root/.npm",
        prune: "npm prune --omit=dev --no-audit --no-fund",
    }
}

/// Whether a start script only serves the files of a build or watches the source.
fn is_dev_server(script: &str) -> bool {
    Regex::new(
        r"^\s*(?:(?:cross-env|npx|bunx|dotenv|[A-Z_]+=\S+)\s+)*(?:vite(?:\s+(?:dev|serve|preview))?(?:\s+-.*)?$|react-scripts\s+start|craco\s+start|ng\s+serve|(?:next|nuxt|nuxi|astro|vitepress|remix|react-router)\s+dev|(?:vite|astro|nuxt|nuxi|vitepress)\s+preview|webpack(?:-dev-server|\s+serve)|vue-cli-service\s+serve|parcel\b|gatsby\s+(?:develop|serve)|docusaurus\s+(?:start|serve)|(?:npx\s+)?@11ty/eleventy|eleventy|expo\s+start|serve\b|http-server|live-server|rsbuild\s+(?:dev|preview)|ng\s*$)",
    )
    .unwrap()
    .is_match(script)
}

/// Runs a script of package.json. Without the package manager in between, which would take tens of
/// megabytes of memory for as long as the application runs, wherever its command is simple.
fn start(manager: &str, name: &str, scripts: &Value) -> String {
    let script = scripts[name].as_str().unwrap_or("").trim();
    let word = script.split_whitespace().next().unwrap_or("");
    let simple = !script.is_empty()
        && !script.contains([
            '&', '|', ';', '<', '>', '`', '$', '(', ')', '{', '}', '\n', '~',
        ])
        && !matches!(word, "npm" | "npx" | "pnpm" | "yarn" | "bunx" | "cd")
        && scripts[format!("pre{name}")].is_null();
    if !simple {
        return format!("exec {manager} run {name}");
    }
    match word.contains('=') {
        true => format!("exec env {script}"),
        false => format!("exec {script}"),
    }
}

const PUBLISHED: &str = r#"for d in dist/*/browser dist dist/* build/client build out .output/public _site .vitepress/dist */.vitepress/dist storybook-static public www; do
  if [ -f "$d/index.html" ] || [ -f "$d/index.csr.html" ]; then found=$d; break; fi
done"#;

fn is_site_folder(path: &str) -> bool {
    !path.is_empty() && super::is_plain_path(path) && crate::build::is_repo_path(path)
}

pub(super) fn recipe(repo: &Repo) -> Option<Result<Recipe, String>> {
    let f = &repo.files;
    if !f.has("package.json") {
        return None;
    }
    let package = f.json("package.json");
    if package.is_null() {
        return Some(Err("The file package.json is not valid JSON.".into()));
    }
    let uses = |name: &str| {
        ["dependencies", "devDependencies"]
            .iter()
            .any(|k| !package[k][name].is_null())
    };
    let scripts = &package["scripts"];
    let script = |name: &str| scripts[name].as_str().unwrap_or("");

    let is_workspace = |files: &super::Files| {
        files.has("pnpm-workspace.yaml") || !files.json("package.json")["workspaces"].is_null()
    };
    let is_app = uses("next")
        || uses("nuxt")
        || uses("astro")
        || uses("vite")
        || !script("start").is_empty()
        || repo.procfile().is_some();
    if repo.folder.is_empty()
        && is_workspace(f)
        && (!is_app || words(script("start"), &["turbo", "nx", "lerna"]))
    {
        // One of its folders is the application.
        return None;
    }
    let shared = !repo.folder.is_empty() && is_workspace(repo.all);
    let root = if shared { "" } else { repo.folder };
    let m = manager(repo, root, &package);
    let node = version(repo, &package);

    let vercel = f.json("vercel.json");
    let netlify: toml::Table = toml::from_str(f.text("netlify.toml")).unwrap_or_default();
    let of_netlify = |key: &str| {
        let value = netlify.get("build").and_then(|b| b.get(key));
        value.and_then(|v| v.as_str()).unwrap_or("").to_string()
    };
    let is_command = |c: &String| !c.trim().is_empty() && !c.chars().any(char::is_control);
    let own_build = Some(vercel["buildCommand"].as_str().unwrap_or("").to_string())
        .filter(is_command)
        .or_else(|| Some(of_netlify("command")).filter(is_command));
    let run_build = format!("{} run build", m.name);
    let build = if let Some(command) = own_build {
        command
    } else if !script("build").is_empty() {
        let turbo = shared && repo.all.has("turbo.json");
        match package["name"].as_str().filter(|_| turbo) {
            Some(name) => format!("npx turbo run build --filter={}", quote(name)),
            None => run_build,
        }
    } else if uses("next") {
        "npx next build".into()
    } else if uses("nuxt") {
        "npx nuxt build".into()
    } else if uses("expo") && uses("react-native-web") {
        "npx expo export -p web".into()
    } else {
        String::new()
    };

    let prisma = uses("prisma") || uses("@prisma/client");
    let schema = f.ending("schema.prisma").next();
    let migrations = f.names.iter().any(|n| n.ends_with("/migration.sql")) && uses("prisma");
    let migrate = if prisma && schema.is_some() && migrations {
        "npx prisma migrate deploy && "
    } else {
        ""
    };

    let begins = script("start");
    let serves = !begins.is_empty() && !is_dev_server(begins);
    let next_config = f.config("next.config.");
    let exports = Regex::new(r#"output['"]?\s*:\s*['"]export['"]"#)
        .unwrap()
        .is_match(next_config);
    let react_router = uses("@react-router/dev") || uses("@remix-run/dev");
    let svelte_node = uses("@sveltejs/kit") && !uses("@sveltejs/adapter-static");
    let nitro = uses("nuxt") && !script("build").contains("generate")
        || uses("nitro")
        || uses("nitropack")
        || uses("@tanstack/react-start")
        || uses("vinxi")
        || uses("@solidjs/start");
    let standalone = uses("next")
        && !exports
        && migrate.is_empty()
        && (begins.is_empty()
            || Regex::new(r"^\s*(?:\S+=\S+\s+)*next(?:\s+start|\s*$)")
                .unwrap()
                .is_match(begins)
            || is_dev_server(begins));
    let astro_node = uses("astro") && uses("@astrojs/node");
    let angular_server = uses("@angular/ssr");

    // The names people know, the most specific ones first.
    let name = [
        ("next", "Next.js"),
        ("nuxt", "Nuxt"),
        ("@sveltejs/kit", "SvelteKit"),
        ("astro", "Astro"),
        ("@react-router/dev", "React Router"),
        ("@remix-run/dev", "Remix"),
        ("@tanstack/react-start", "TanStack Start"),
        ("@solidjs/start", "SolidStart"),
        ("gatsby", "Gatsby"),
        ("@docusaurus/core", "Docusaurus"),
        ("vitepress", "VitePress"),
        ("@11ty/eleventy", "Eleventy"),
        ("@angular/core", "Angular"),
        ("@nestjs/core", "NestJS"),
        ("expo", "Expo"),
        ("react-scripts", "Create React App"),
        ("vite", "Vite"),
        ("@vue/cli-service", "Vue"),
        ("fastify", "Fastify"),
        ("hono", "Hono"),
        ("koa", "Koa"),
        ("express", "Express"),
    ]
    .iter()
    .find(|(dep, _)| uses(dep))
    .map_or("Node.js", |(_, name)| name);

    let at = |path: &str| match repo.folder {
        folder if shared => format!("/app/{folder}{path}"),
        _ => format!("/app{path}"),
    };
    let mut base = format!(
        "FROM node:{node}-slim AS base\nWORKDIR /app\nENV PORT={PORT} HOST=0.0.0.0 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1 npm_config_update_notifier=false\nENV PATH={}/node_modules/.bin:/app/node_modules/.bin:$PATH\n",
        quote(&at(""))
    );
    let needs_ssl = prisma && {
        let version = package["dependencies"]["@prisma/client"]
            .as_str()
            .or(package["devDependencies"]["prisma"].as_str());
        first(r"(\d+)", version.unwrap_or("")).is_none_or(|v| v.parse().unwrap_or(0) < 7)
    };
    let compiles = [
        "bcrypt",
        "canvas",
        "argon2",
        "sqlite3",
        "better-sqlite3",
        "node-gyp",
        "isolated-vm",
        "node-pty",
        "re2",
    ]
    .iter()
    .any(|d| uses(d));
    if needs_ssl {
        base += "RUN apt-get update -q && apt-get install -yq --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*\n";
    }
    base += &m.setup;

    let mut text = format!("{base}FROM base AS build\n");
    if compiles {
        text += "RUN apt-get update -q && apt-get install -yq --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*\n";
    }
    let copy = if shared {
        "COPY . .\n".into()
    } else {
        repo.copy_folder("")
    };
    let hooks = ["preinstall", "install", "postinstall", "prepare"]
        .iter()
        .any(|h| !script(h).is_empty());
    let early = !shared
        && !hooks
        && !is_workspace(f)
        && !f
            .names
            .iter()
            .any(|n| n.starts_with("patches/") || n.starts_with(".yarn/"))
        && package["dependencies"]
            .as_object()
            .into_iter()
            .flatten()
            .all(|(_, v)| !v.as_str().unwrap_or("").contains(':'));
    if early {
        let names: Vec<_> = [
            "package.json",
            "package-lock.json",
            "npm-shrinkwrap.json",
            "pnpm-lock.yaml",
            "yarn.lock",
            ".yarnrc.yml",
            ".yarnrc",
            "bun.lock",
            "bun.lockb",
            ".npmrc",
            "bunfig.toml",
        ]
        .iter()
        .filter(|n| f.has(n))
        .map(|n| match repo.folder {
            "" => (*n).to_string(),
            folder => format!("{folder}/{n}"),
        })
        .chain(["./".into()])
        .collect();
        _ = writeln!(text, "COPY {}", Value::from(names));
    } else {
        text += &copy;
    }
    let cache = format!("--mount=type=cache,target={} ", m.cache);
    text += &run_with_env(&cache, &format!("unset NODE_ENV; {{ {}; }}", m.install));
    if early {
        text += &copy;
    }
    if shared {
        _ = writeln!(text, "WORKDIR {}", quote(&at("")));
    }
    if prisma && schema.is_some() && uses("prisma") {
        // The settings of Prisma 7 fail without the address of a database, though none is used here.
        text += &run_with_env(
            "",
            "export DATABASE_URL=\"${DATABASE_URL:-postgresql://localhost/none}\"; npx prisma generate",
        );
    }
    text += "ARG OPENDEPLOY_ENV\n";
    if !build.is_empty() {
        let mut env = String::new();
        if standalone {
            env += "export NEXT_PRIVATE_STANDALONE=true; ";
        }
        if uses("@sveltejs/adapter-auto") && !uses("@sveltejs/adapter-node") {
            // The only name under which adapter-auto builds a server for Node.js.
            env += "export GCP_BUILDPACKS=1; ";
        }
        if nitro {
            env += "export NITRO_PRESET=\"${NITRO_PRESET:-node-server}\"; ";
        }
        text += &run_with_env(&cache, &format!("{HEAP}{env}export CI=true; {build}"));
    }

    let finish = |text: String, from: &str, command: &str, name: &str| {
        let volumes = repo.drop_rights(USER);
        let place = if shared {
            format!("WORKDIR {}\n", quote(&at("")))
        } else {
            String::new()
        };
        repo.named(
            name,
            format!(
                "{text}FROM base\nENV NODE_ENV=production HOME=/tmp\nCOPY --from=build --chown={USER} {from} /app\n{place}{volumes}EXPOSE {PORT}\nCMD [\"sh\", \"-c\", {}]\n",
                json(command)
            ),
        )
    };

    let site = |mut text: String, spa: bool| {
        let chosen = [
            repo.choices.publish.clone(),
            vercel["outputDirectory"].as_str().unwrap_or("").to_string(),
            of_netlify("publish"),
        ]
        .into_iter()
        .map(|p| p.trim_matches('/').to_string())
        .find(|p| is_site_folder(p));
        let find = match chosen {
            Some(folder) => format!("found={}", quote(&folder)),
            None if uses("gatsby") => "found=public".into(),
            None => PUBLISHED.into(),
        };
        text += &format!(
            "RUN <<'END'\nset -e\nfound=\n{find}\nif [ ! -d \"$found\" ]; then echo 'The build made no folder with an index.html. Set the publish folder in the build settings.' >&2; exit 1; fi\nmkdir /site\ncp -a \"$found/.\" /site\n[ -f /site/index.html ] || [ ! -f /site/index.csr.html ] || mv /site/index.csr.html /site/index.html\nEND\n"
        );
        repo.site(name, &text, spa)
    };

    if let Some(command) = repo.procfile() {
        return Some(Ok(finish(
            text,
            "/app",
            &format!("{migrate}{command}"),
            name,
        )));
    }
    if uses("next") && exports {
        return Some(Ok(site(text, false)));
    }
    if standalone {
        text += "RUN <<'END'
set -e
server=$(cd .next/standalone 2>/dev/null && find . -name server.js ! -path '*/node_modules/*' | head -n 1)
if [ -n \"$server\" ]; then
  place=$(dirname \"$server\")
  cp -a .next/standalone /out
  cp -a .next/static \"/out/$place/.next/static\"
  [ ! -d public ] || cp -a public \"/out/$place/public\"
  printf 'cd \"/app/%s\" && exec node server.js\\n' \"$place\" > /out/.start
else
  cp -a /app /out
  printf 'cd \"%s\" && exec next start\\n' \"$PWD\" > /out/.start
fi
END
";
        return Some(Ok(finish(text, "/out", "exec sh /app/.start", name)));
    }
    if nitro {
        _ = writeln!(text, "RUN mkdir /out && cp -a .output /out/.output");
        let mut recipe = finish(
            text,
            "/out",
            "exec node /app/.output/server/index.mjs",
            name,
        );
        if shared {
            recipe.dockerfile = recipe.dockerfile.replacen(
                &format!("/app\nWORKDIR {}\n", quote(&at(""))),
                "/app\n",
                1,
            );
        }
        return Some(Ok(recipe));
    }

    let ssr_off = react_router
        && Regex::new(r"ssr\s*:\s*false").unwrap().is_match(&format!(
            "{}{}",
            f.config("react-router.config."),
            f.config("vite.config.")
        ));
    let command = if angular_server && !serves {
        Some("exec node dist/*/server/server.mjs".to_string())
    } else if svelte_node && !serves {
        Some("exec node build".into())
    } else if astro_node && !serves {
        Some("exec node dist/server/entry.mjs".into())
    } else if ssr_off {
        None
    } else if uses("@nestjs/core") {
        Some(match (script("start:prod").is_empty(), build.is_empty()) {
            (false, _) => start(m.name, "start:prod", scripts),
            (true, false) => "exec node dist/main".into(),
            (true, true) => start(m.name, "start", scripts),
        })
    } else if serves {
        Some(start(m.name, "start", scripts))
    } else if !build.is_empty()
        && (begins.is_empty() || is_dev_server(begins))
        && [
            "vite",
            "react-scripts",
            "@vue/cli-service",
            "@angular/core",
            "gatsby",
            "@docusaurus/core",
            "vitepress",
            "@11ty/eleventy",
            "astro",
            "parcel",
            "webpack",
            "@rsbuild/core",
            "expo",
            "@storybook/react",
            "@craco/craco",
        ]
        .iter()
        .any(|d| uses(d))
    {
        None
    } else {
        let main = package["main"].as_str().unwrap_or("");
        let exists = |n: &&str| f.has(n.trim_start_matches("./"));
        let plain = [
            "server.js",
            "index.js",
            "app.js",
            "main.js",
            "server.mjs",
            "index.mjs",
            "src/server.js",
            "src/index.js",
            "src/app.js",
            "src/main.js",
        ];
        let typed = [
            "server.ts",
            "index.ts",
            "app.ts",
            "main.ts",
            "src/server.ts",
            "src/index.ts",
            "src/app.ts",
            "src/main.ts",
        ];
        let built = [
            "dist/server.js",
            "dist/index.js",
            "dist/app.js",
            "dist/main.js",
            "build/index.js",
            "build/server.js",
        ];
        if let Some(file) = Some(main)
            .filter(|m| super::is_plain_path(m))
            .filter(|m| !m.is_empty() && (exists(m) || !build.is_empty() && m.contains('/')))
        {
            Some(format!("exec node {}", quote(file)))
        } else if let Some(file) = typed
            .iter()
            .find(|n| exists(n))
            .filter(|_| build.is_empty())
        {
            let run = if m.name == "bun" {
                "bun"
            } else {
                "npx --yes tsx"
            };
            Some(format!("exec {run} {file}"))
        } else if !build.is_empty() && !plain.iter().any(|n| exists(n)) {
            Some(format!(
                "for f in {}; do [ ! -f $f ] || exec node $f; done; echo 'Nothing to start was found. Add a start script to package.json.' >&2; exit 1",
                built.join(" ")
            ))
        } else if let Some(file) = plain.iter().find(|n| exists(n)) {
            Some(format!("exec node {file}"))
        } else if f.has("index.html") {
            return None;
        } else {
            return Some(Err("The file package.json has neither a build nor a start script, and there is no server.js or index.js.".into()));
        }
    };
    let Some(command) = command else {
        let single = ssr_off
            || ![
                "gatsby",
                "@docusaurus/core",
                "vitepress",
                "@11ty/eleventy",
                "astro",
            ]
            .iter()
            .any(|d| uses(d));
        return Some(Ok(site(text, single && !svelte_node)));
    };
    let dev = package["devDependencies"].as_object();
    let of_dev = dev.into_iter().flatten().any(|(d, _)| {
        let tool = d.rsplit('/').next().unwrap_or(d);
        command.contains(tool)
    });
    let bare = command.starts_with("exec node ") || command.starts_with("for ");
    if !shared
        && !prisma
        && !m.prune.is_empty()
        && !of_dev
        && bare
        && dev.is_some_and(|d| !d.is_empty())
    {
        text += &run_with_env(&cache, &format!("{} || true", m.prune));
    }
    Some(Ok(finish(
        text,
        "/app",
        &format!("{migrate}{command}"),
        name,
    )))
}
