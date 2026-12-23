use std::fmt::Write;

use serde_json::Value;

use super::{DIR, PORT, Recipe, Repo, USER, first, json, run_with_env, words};
use crate::util::quote;

fn number(text: &str) -> Option<u32> {
    text.trim().parse().ok()
}

pub(super) fn dotnet(repo: &Repo) -> Option<Result<Recipe, String>> {
    let f = &repo.files;
    let project =
        |n: &&String| n.ends_with(".csproj") || n.ends_with(".fsproj") || n.ends_with(".vbproj");
    let solution = f
        .names
        .iter()
        .any(|n| !n.contains('/') && (n.ends_with(".sln") || n.ends_with(".slnx") || project(&n)));
    if !solution && repo.folder.is_empty() {
        return None;
    }
    let mut projects: Vec<(u8, &String, &str)> = f
        .names
        .iter()
        .filter(project)
        .filter(|n| super::is_plain_path(n))
        .filter_map(|n| {
            let text = f.text(n);
            let place = if text.contains("Microsoft.NET.Test.Sdk") {
                return None;
            } else if text.contains("Microsoft.NET.Sdk.Web\"") {
                // A program that others in the solution start, such as the host of .NET Aspire.
                if n.contains("AppHost") {
                    return None;
                } else {
                    0
                }
            } else if text.contains("Sdk.BlazorWebAssembly") {
                1
            } else if text.contains("Sdk.Worker") {
                2
            } else if text.contains("<OutputType>Exe") && !text.contains("Aspire.Hosting") {
                3
            } else if text.contains("ToolsVersion=") || text.contains("<TargetFrameworkVersion>v") {
                4
            } else {
                return None;
            };
            Some((place, n, text))
        })
        .collect();
    projects.sort_by_key(|(place, n, _)| (*place, n.split('/').count(), (*n).clone()));
    let (place, file, text) = projects.first()?;
    if *place == 4 {
        return Some(Err(format!(
            "{file} is for the old .NET Framework, which runs only on Windows. Move it to .NET 8 or newer."
        )));
    }
    let framework = |t: &str| first(r"<TargetFrameworks?>[^<]*?net(\d+\.\d+)[^<]*<", t);
    let version = framework(text)
        .or_else(|| {
            f.ending("Directory.Build.props")
                .find_map(|n| framework(f.text(n)))
        })
        .or_else(|| {
            repo.all
                .ending("Directory.Build.props")
                .find_map(|n| framework(repo.all.text(n)))
        })
        .unwrap_or("10.0".into());
    let stem = file.rsplit('/').next().unwrap_or(file);
    let stem = stem.rsplit_once('.').map_or(stem, |(s, _)| s);
    let assembly = first(r"<AssemblyName>([^<$]+)<", text).unwrap_or(stem.into());
    let path = match repo.folder {
        "" => file.to_string(),
        folder => format!("{folder}/{file}"),
    };
    let mut build = format!(
        "FROM mcr.microsoft.com/dotnet/sdk:{version} AS build\nWORKDIR /src\nENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1\n"
    );
    if f.ending("package.json").next().is_some() {
        build += "COPY --from=node:24-slim /usr/local/bin /usr/local/bin\nCOPY --from=node:24-slim /usr/local/lib/node_modules /usr/local/lib/node_modules\n";
    }
    build += "COPY . .\n";
    // It may ask for exactly the SDK of the developer's computer.
    build += "RUN find . -name global.json -maxdepth 4 -delete\nARG OPENDEPLOY_ENV\n";
    build += &run_with_env(
        "--mount=type=cache,target=/root/.nuget/packages ",
        &format!(
            "dotnet publish {} -c Release -o /out -p:UseAppHost=false",
            quote(&path)
        ),
    );
    if *place == 1 {
        build += "RUN mv /out/wwwroot /site\n";
        return Some(Ok(repo.site("Blazor WebAssembly", &build, true)));
    }
    let image = if *place == 0 { "aspnet" } else { "runtime" };
    let mut recipe = repo.named(
        if *place == 0 { "ASP.NET Core" } else { ".NET" },
        format!(
            "{build}FROM mcr.microsoft.com/dotnet/{image}:{version}\nWORKDIR /app\nENV ASPNETCORE_URLS=http://+:{PORT} PORT={PORT} HOME=/tmp DOTNET_gcServer=0\nCOPY --from=build --chown={USER} /out ./\n{}EXPOSE {PORT}\nCMD [\"dotnet\", {}]\n",
            repo.drop_rights(USER),
            json(&format!("{assembly}.dll"))
        ),
    );
    if projects.iter().filter(|p| p.0 == 0).count() > 1 {
        recipe.notes.push(format!("The solution holds several web projects. This is {file}. Set another folder to run a different one."));
    }
    Some(Ok(recipe))
}

pub(super) fn php(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    if !f.has("composer.json") && !f.has("index.php") && !f.has("public/index.php") {
        return None;
    }
    let composer = f.json("composer.json");
    let needs = |name: &str| !composer["require"][name].is_null();
    let laravel = f.has("artisan");
    let wanted = composer["require"]["php"].as_str().unwrap_or("");
    let version = match first(r"(\d+\.\d+)", wanted).as_deref() {
        Some("8.5") => "8.5",
        Some("8.4") => "8.4",
        _ if wanted.contains("8.5") => "8.5",
        Some("8.0" | "8.1") if !wanted.contains('^') && !wanted.contains(">=") => "8.1",
        Some(v) if v.starts_with("7.") && !wanted.contains("8") => "7.4",
        _ => "8.4",
    };
    let web = if f.has("public/index.php") {
        "/public"
    } else if f.has("web/index.php") {
        "/web"
    } else {
        ""
    };
    let mut extensions: Vec<&str> = composer["require"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(k, _)| k.strip_prefix("ext-"))
        .filter(|e| {
            matches!(
                *e,
                "gd" | "intl"
                    | "bcmath"
                    | "exif"
                    | "soap"
                    | "imagick"
                    | "mongodb"
                    | "gmp"
                    | "sockets"
                    | "calendar"
                    | "ldap"
                    | "xsl"
                    | "mysqli"
                    | "apcu"
            )
        })
        .collect();
    let mut also = |yes: bool, name: &'static str| {
        if yes && !extensions.contains(&name) {
            extensions.push(name);
        }
    };
    also(needs("filament/filament"), "intl");
    also(
        needs("mongodb/laravel-mongodb") || needs("mongodb/mongodb"),
        "mongodb",
    );
    also(
        needs("intervention/image") || needs("spatie/laravel-medialibrary"),
        "gd",
    );
    also(
        composer["require"].is_null() || f.has("wp-load.php"),
        "mysqli",
    );
    let mut text = format!(
        "FROM serversideup/php:{version}-fpm-nginx AS base\nUSER root\nENV NGINX_HTTP_PORT={PORT} NGINX_LISTEN_IP_PROTOCOL=ipv4 NGINX_WEBROOT=/var/www/html{web} PHP_OPCACHE_ENABLE=1 SHOW_WELCOME_MESSAGE=false PHP_FPM_PM_MAX_CHILDREN=10\n"
    );
    if !extensions.is_empty() {
        _ = writeln!(text, "RUN install-php-extensions {}", extensions.join(" "));
    }
    text += "FROM base AS build\n";
    text += &repo.copy_folder("");
    text += "ARG OPENDEPLOY_ENV\n";
    if f.has("composer.json") {
        text += &run_with_env(
            "--mount=type=cache,target=/tmp/composer ",
            "export COMPOSER_CACHE_DIR=/tmp/composer COMPOSER_ALLOW_SUPERUSER=1; composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader",
        );
    }
    let assets = !f.json("package.json")["scripts"]["build"].is_null();
    if assets {
        text += "FROM node:24-slim AS assets\nWORKDIR /app\nCOPY --from=build /var/www/html ./\nARG OPENDEPLOY_ENV\n";
        let install = if f.has("package-lock.json") {
            "npm ci || npm install"
        } else {
            "npm install"
        };
        text += &run_with_env(
            "--mount=type=cache,target=/root/.npm ",
            &format!("unset NODE_ENV; {{ {install}; }} && npm run build && rm -rf node_modules"),
        );
    }
    let user = "www-data:www-data";
    if laravel {
        text += "FROM base\nENV AUTORUN_ENABLED=true APP_ENV=production LOG_CHANNEL=stderr\n";
    } else {
        text += "FROM base\nENV APP_ENV=prod\n";
    }
    let from = if assets {
        "assets /app/"
    } else {
        "build /var/www/html/"
    };
    _ = writeln!(text, "COPY --chown={user} --from={from} /var/www/html/");
    text += &repo
        .drop_rights(user)
        .replace(&format!("USER {user}"), "USER www-data");
    _ = writeln!(text, "EXPOSE {PORT}");
    let name = if laravel {
        "Laravel"
    } else if f.has("wp-load.php") {
        "WordPress"
    } else if needs("symfony/framework-bundle") {
        "Symfony"
    } else {
        "PHP"
    };
    let mut recipe = repo.named(name, text);
    if laravel {
        recipe.reads = vec![
            "APP_KEY",
            "APP_URL",
            "DB_CONNECTION",
            "DB_HOST",
            "DB_PORT",
            "DB_DATABASE",
            "DB_USERNAME",
            "DB_PASSWORD",
        ];
    }
    Some(recipe)
}

pub(super) fn ruby(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    if !f.has("Gemfile") {
        return None;
    }
    let (gems, lock) = (f.text("Gemfile"), f.text("Gemfile.lock"));
    let rails = f.has("bin/rails") || f.has("config/application.rb");
    let wanted = first(r"(\d+\.\d+)", f.text(".ruby-version"))
        .or_else(|| first(r#"(?m)^ruby ["'~> ]*(\d+\.\d+)"#, gems))
        .unwrap_or("3.4".into());
    let env = format!(
        "WORKDIR /app\nENV PORT={PORT} RAILS_ENV=production RACK_ENV=production BUNDLE_WITHOUT=development:test RAILS_LOG_TO_STDOUT=1 RAILS_SERVE_STATIC_FILES=1 MALLOC_ARENA_MAX=2 HOME=/tmp\n"
    );
    let mut text = format!("FROM ruby:{wanted} AS build\n{env}");
    let assets = f.has("package.json");
    if assets {
        text += "COPY --from=node:24-slim /usr/local/bin/node /usr/local/bin/node\nCOPY --from=node:24-slim /usr/local/lib/node_modules /usr/local/lib/node_modules\nRUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && npm i -g --silent yarn@1\n";
    }
    text += &repo.copy_folder("");
    text += "ARG OPENDEPLOY_ENV\n";
    text += &run_with_env(
        "--mount=type=cache,target=/usr/local/bundle/cache ",
        "bundle install --jobs 4 --retry 3",
    );
    if assets {
        text += &run_with_env(
            "",
            if f.has("yarn.lock") {
                "yarn install"
            } else {
                "npm install"
            },
        );
    }
    if rails {
        text += &run_with_env(
            "",
            "SECRET_KEY_BASE_DUMMY=1 SECRET_KEY_BASE=${SECRET_KEY_BASE:-none} bundle exec rails assets:precompile || echo 'There are no assets to build.'",
        );
    }
    // The small image lacks the libraries that some packages were compiled against.
    text += "RUN rm -rf node_modules; mkdir -p tmp log storage /lib-app; find /usr/local/bundle -name '*.so' -exec ldd {} + 2>/dev/null | awk '$2 == \"=>\" && $3 ~ /^\\/(usr\\/)?lib/ && $1 !~ /^(libc|libm|libdl|librt|libpthread|libgcc_s|libstdc)/ { print $3 }' | sort -u | xargs -r -I% cp -L % /lib-app\n";
    let whole = ["ruby-vips", "rmagick", "mini_magick"]
        .iter()
        .any(|g| words(lock, &[g]) || words(gems, &[g]));
    _ = writeln!(
        text,
        "FROM ruby:{wanted}{}\n{env}ENV LD_LIBRARY_PATH=/usr/local/lib/app\nCOPY --from=build /lib-app /usr/local/lib/app\nCOPY --from=build /usr/local/bundle /usr/local/bundle\nCOPY --from=build --chown={USER} /app /app",
        if whole { "" } else { "-slim" }
    );
    text += &repo.drop_rights(USER);
    let command = match repo.procfile() {
        Some(command) => command,
        None if rails => format!(
            "bundle exec rails db:prepare && exec bundle exec rails server -b 0.0.0.0 -p {PORT}"
        ),
        None if words(gems, &["puma"]) || words(lock, &["puma"]) => {
            format!("exec bundle exec puma -b tcp://0.0.0.0:{PORT}")
        }
        None if f.has("config.ru") => format!("exec bundle exec rackup -o 0.0.0.0 -p {PORT}"),
        None => {
            let file = ["app.rb", "server.rb", "main.rb"]
                .into_iter()
                .find(|n| f.has(n))?;
            format!("exec bundle exec ruby {file} -o 0.0.0.0 -p {PORT}")
        }
    };
    _ = writeln!(
        text,
        "EXPOSE {PORT}\nCMD [\"sh\", \"-c\", {}]",
        json(&command)
    );
    let mut recipe = repo.named(if rails { "Ruby on Rails" } else { "Ruby" }, text);
    if rails {
        recipe.reads = vec!["DATABASE_URL", "SECRET_KEY_BASE"];
    }
    Some(recipe)
}

pub(super) fn java(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    let maven = f.text("pom.xml");
    let gradle = ["build.gradle.kts", "build.gradle"]
        .into_iter()
        .find(|n| f.has(n));
    if maven.is_empty() && gradle.is_none() {
        return None;
    }
    let text = gradle.map_or(maven, |n| f.text(n));
    // The project of a phone app, which no server can run.
    if text.contains("com.android") {
        return None;
    }
    let wanted = [
        r"<java\.version>\s*(?:1\.)?(\d+)",
        r"<maven\.compiler\.(?:release|source)>\s*(?:1\.)?(\d+)",
        r"<release>\s*(\d+)",
        r"JavaLanguageVersion\.of\((\d+)\)",
        r"JavaVersion\.VERSION_(?:1_)?(\d+)",
        r"jvmToolchain\((\d+)\)",
        r"sourceCompatibility\s*=\s*['\x22]?(?:1\.)?(\d+)",
    ]
    .iter()
    .find_map(|p| first(p, text))
    .and_then(|v| number(&v));
    let jdk = match wanted {
        Some(v) if v > 21 => 25,
        Some(v) if (12..=17).contains(&v) && gradle.is_some() => 17,
        Some(v) if v <= 11 && gradle.is_some() => 11,
        _ => 21,
    };
    let quarkus = text.contains("quarkus");
    let mut build = if gradle.is_some() {
        let image = match f.has("gradlew") {
            true => format!("eclipse-temurin:{jdk}-jdk"),
            false => format!("gradle:jdk{jdk}"),
        };
        let tool = if f.has("gradlew") {
            "sh ./gradlew"
        } else {
            "gradle"
        };
        let task = if text.contains("org.springframework.boot") {
            "bootJar"
        } else if text.contains("io.ktor.plugin") {
            "buildFatJar"
        } else if text.contains("shadow") {
            "shadowJar"
        } else {
            "build"
        };
        format!(
            "FROM {image} AS build\nWORKDIR /src\n{}ARG OPENDEPLOY_ENV\n{}",
            repo.copy_folder(""),
            run_with_env(
                "--mount=type=cache,target=/gradle ",
                &format!("export GRADLE_USER_HOME=/gradle; {tool} --no-daemon {task} -x test")
            )
        )
    } else {
        format!(
            "FROM maven:3-eclipse-temurin-{jdk} AS build\nWORKDIR /src\n{}ARG OPENDEPLOY_ENV\n{}",
            repo.copy_folder(""),
            run_with_env(
                "--mount=type=cache,target=/root/.m2 ",
                "mvn -B -ntp -DskipTests package"
            )
        )
    };
    build += "RUN <<'END'
set -e
mkdir /out
fast=$(find . -type d \\( -path '*/target/quarkus-app' -o -path '*/build/quarkus-app' \\) | head -n 1)
if [ -n \"$fast\" ]; then cp -a \"$fast/.\" /out; mv /out/quarkus-run.jar /out/app.jar; exit 0; fi
jar=$(find . -name '*.jar' \\( -path '*/target/*' -o -path '*/build/libs/*' \\) ! -name '*-sources.jar' ! -name '*-javadoc.jar' ! -name '*-plain.jar' ! -name '*-tests.jar' ! -name 'original-*' ! -path '*/wrapper/*' ! -path '*/lib/*' -printf '%s %p\\n' | sort -rn | head -n 1 | cut -d' ' -f2-)
if [ -z \"$jar\" ]; then echo 'The build made no jar file to run.' >&2; exit 1; fi
cp \"$jar\" /out/app.jar
END
";
    let name = if text.contains("org.springframework.boot") {
        "Spring Boot"
    } else if quarkus {
        "Quarkus"
    } else {
        "Java"
    };
    let mut recipe = repo.named(
        name,
        format!(
            "{build}FROM eclipse-temurin:{jdk}-jre\nWORKDIR /app\nENV PORT={PORT} SERVER_PORT={PORT} QUARKUS_HTTP_PORT={PORT} HOME=/tmp\nCOPY --from=build --chown={USER} /out ./\n{}EXPOSE {PORT}\nCMD [\"sh\", \"-c\", \"exec java -XX:MaxRAMPercentage=60 $JAVA_OPTS -jar app.jar\"]\n",
            repo.drop_rights(USER)
        ),
    );
    if name == "Spring Boot" {
        recipe.reads = vec![
            "SPRING_DATASOURCE_URL",
            "SPRING_DATASOURCE_USERNAME",
            "SPRING_DATASOURCE_PASSWORD",
        ];
        if text.contains("data-redis") {
            recipe.reads.extend([
                "SPRING_DATA_REDIS_HOST",
                "SPRING_DATA_REDIS_PORT",
                "SPRING_DATA_REDIS_PASSWORD",
            ]);
        }
        if text.contains("data-mongodb") {
            recipe.reads.push("SPRING_DATA_MONGODB_URI");
        }
    }
    Some(recipe)
}

pub(super) fn go(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    if !f.has("go.mod") {
        return None;
    }
    let place = |name: &str| {
        let folder = name
            .trim_end_matches("/main.go")
            .rsplit('/')
            .next()
            .unwrap_or("");
        ["server", "api", "web", "app"]
            .iter()
            .position(|l| *l == folder)
            .unwrap_or(9)
    };
    let main = if f.names.iter().any(|n| {
        !n.contains('/')
            && n.ends_with(".go")
            && (n == "main.go" || first(r"(?m)^(func main\()", f.text(n)).is_some())
    }) {
        ".".to_string()
    } else {
        let mut mains: Vec<_> = f
            .ending("/main.go")
            .filter(|n| super::is_plain_path(n))
            .collect();
        mains.sort_by_key(|n| (place(n), n.split('/').count(), (*n).clone()));
        format!("./{}", mains.first()?.trim_end_matches("/main.go"))
    };
    let native = f.text("go.mod").contains("mattn/go-sqlite3");
    let (cgo, tools) = if native {
        (1, "RUN apk add --no-cache gcc musl-dev\n")
    } else {
        (0, "")
    };
    Some(repo.named(
        "Go",
        format!(
            "FROM golang:1-alpine AS build\nWORKDIR /src\nENV GOTOOLCHAIN=auto CGO_ENABLED={cgo}\n{tools}{}ARG OPENDEPLOY_ENV\n{}FROM alpine:3\nWORKDIR /app\nENV PORT={PORT} HOST=0.0.0.0 GIN_MODE=release HOME=/tmp\n{}COPY --from=build --chown={USER} /server /usr/local/bin/server\n{}EXPOSE {PORT}\nCMD {}\n",
            repo.copy_folder(""),
            run_with_env("--mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build ", &format!("go build -trimpath -tags timetzdata -ldflags='-s -w' -o /server {}", quote(&main))),
            // Templates, public files and migrations are read while it runs.
            repo.copy_folder(&format!("--chown={USER} ")),
            repo.drop_rights(USER),
            match repo.procfile().filter(|p| p.contains(' ')) {
                Some(command) if command.starts_with("server ") => Value::from(vec!["sh", "-c", &command]).to_string(),
                _ => "[\"server\"]".into(),
            }
        ),
    ))
}

pub(super) fn rust(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    if !f.has("Cargo.toml") {
        return None;
    }
    let read = |n: &str| toml::from_str::<toml::Table>(f.text(n)).unwrap_or_default();
    let has_main = |folder: &str| {
        f.has(&format!("{folder}src/main.rs"))
            || f.names
                .iter()
                .any(|n| n.starts_with(&format!("{folder}src/bin/")))
    };
    let member = if has_main("") {
        String::new()
    } else {
        let mut members: Vec<_> = f
            .ending("/Cargo.toml")
            .filter_map(|n| n.strip_suffix("Cargo.toml"))
            .filter(|m| has_main(m) && super::is_plain_path(m))
            .collect();
        members.sort_by_key(|m| !(m.contains("server") || m.contains("api") || m.contains("web")));
        (*members.first()?).to_string()
    };
    let manifest = read(&format!("{member}Cargo.toml"));
    let package = manifest
        .get("package")
        .and_then(|p| p.get("name"))
        .and_then(|n| n.as_str())?;
    let bins: Vec<&str> = manifest
        .get("bin")
        .and_then(|b| b.as_array())
        .into_iter()
        .flatten()
        .filter_map(|b| b.get("name")?.as_str())
        .collect();
    let default = manifest
        .get("package")
        .and_then(|p| p.get("default-run"))
        .and_then(|n| n.as_str());
    let bin = default.or(bins.first().copied()).unwrap_or(package);
    let valid = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
    };
    if !valid(package) || !valid(bin) {
        return None;
    }
    let mounts = "--mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/src/target ";
    Some(repo.named(
        "Rust",
        format!(
            "FROM rust:1-bookworm AS build\nWORKDIR /src\n{}ARG OPENDEPLOY_ENV\n{}FROM debian:bookworm-slim\nWORKDIR /app\nENV PORT={PORT} HOST=0.0.0.0 ROCKET_ADDRESS=0.0.0.0 ROCKET_PORT={PORT} LD_LIBRARY_PATH=/usr/local/lib/app HOME=/tmp\nCOPY --from=build /etc/ssl/certs /etc/ssl/certs\nCOPY --from=build /lib-app /usr/local/lib/app\n{}COPY --from=build /server /usr/local/bin/{bin}\n{}EXPOSE {PORT}\nCMD [{}]\n",
            repo.copy_folder(""),
            run_with_env(mounts, &format!("SQLX_OFFLINE=${{SQLX_OFFLINE:-true}} cargo build --release -p {package} --bin {bin} && cp target/release/{bin} /server && mkdir /lib-app && {{ ldd /server | awk '/libssl|libcrypto|libpq|libsqlite|libmariadb|libz/ {{ print $3 }}' | xargs -r -I% cp -L % /lib-app; }}")),
            repo.copy_folder(&format!("--chown={USER} ")),
            repo.drop_rights(USER),
            json(bin)
        ),
    ))
}

/// The name under which Python imports a file.
fn module(file: &str) -> Option<String> {
    let path = file.strip_suffix(".py")?;
    let path = path.strip_prefix("src/").unwrap_or(path);
    let path = path.strip_suffix("/__init__").unwrap_or(path);
    let valid = path
        .chars()
        .all(|c| c.is_alphanumeric() || "_/".contains(c));
    valid.then(|| path.replace('/', "."))
}

fn python_packages(repo: &Repo) -> String {
    let f = &repo.files;
    let files = f
        .names
        .iter()
        .filter(|n| !n.contains('/') || n.starts_with("requirements/"));
    files
        .filter(|n| {
            n.contains("requirements") || matches!(n.as_str(), "pyproject.toml" | "Pipfile")
        })
        .map(|n| f.text(n).to_lowercase() + "\n")
        .collect()
}

pub(super) fn python(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    let packages = python_packages(repo);
    let known = !repo.files.python.is_empty()
        || f.has("manage.py")
        || words(&packages, &["streamlit", "gradio", "django"])
        || repo.procfile().is_some();
    // Without package.json there is nothing else that it could be.
    if packages.is_empty() || f.has("package.json") && !known {
        return None;
    }
    let uses = |name: &str| words(&packages, &[name]);
    let project = f.text("pyproject.toml");
    let wanted = first(r"(3\.\d+)", f.text(".python-version"))
        .or_else(|| first(r"(3\.\d+)", f.text("runtime.txt")))
        .or_else(|| {
            first(
                r#"(?m)^(?:requires-python|python)\s*=\s*"[~^=]=?\s*(3\.\d+)"#,
                project,
            )
        })
        .or_else(|| first(r#"python_version\s*=\s*"(3\.\d+)"#, f.text("Pipfile")))
        .unwrap_or("3.13".into());

    // What compiles the packages, and what they need when they run.
    let (mut tools, mut libraries): (Vec<&str>, Vec<&str>) = Default::default();
    let mut also = |yes: bool, build: &[&'static str], run: &[&'static str]| {
        if yes {
            tools.extend(build);
            libraries.extend(run);
        }
    };
    let psycopg = Regex(r"(?m)psycopg2(?:\s|=|>|<|~|\x22|$)").found(&packages);
    also(psycopg, &["gcc", "libpq-dev"], &["libpq5"]);
    also(
        uses("mysqlclient"),
        &["gcc", "pkg-config", "default-libmysqlclient-dev"],
        &["libmariadb3"],
    );
    also(uses("opencv-python"), &[], &["libgl1", "libglib2.0-0"]);
    also(
        uses("weasyprint"),
        &[],
        &["libpango-1.0-0", "libpangoft2-1.0-0"],
    );
    also(packages.contains("git+"), &["git"], &[]);
    let packages_of = |list: &[&str]| match list {
        [] => String::new(),
        list => format!(
            "RUN apt-get update -q && apt-get install -yq --no-install-recommends {} && rm -rf /var/lib/apt/lists/*\n",
            list.join(" ")
        ),
    };
    let mut base = format!(
        "FROM python:{wanted}-slim AS base\nWORKDIR /app\nENV PORT={PORT} HOST=0.0.0.0 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app:/app/src VIRTUAL_ENV=/venv PATH=/venv/bin:$PATH HOME=/tmp\n"
    );
    base += &packages_of(&libraries);
    let mut text = format!(
        "{base}FROM base AS build\n{}ENV UV_PROJECT_ENVIRONMENT=/venv UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never\nRUN pip install -q --root-user-action=ignore --no-cache-dir uv && uv venv -q /venv\n",
        packages_of(&tools)
    );
    let list = [
        "requirements.txt",
        "requirements/production.txt",
        "requirements/prod.txt",
        "requirements/base.txt",
        "requirements-prod.txt",
    ]
    .into_iter()
    .find(|n| f.has(n));
    let nested = list.is_some_and(|l| {
        f.text(l)
            .lines()
            .any(|l| l.trim_start().starts_with(['-', '.']))
    });
    let install = if f.has("uv.lock") {
        "uv sync --no-dev --no-install-project --frozen || uv sync --no-dev --no-install-project"
            .to_string()
    } else if let Some(list) = list {
        format!("uv pip install -r {list}")
    } else if f.has("poetry.lock") || project.contains("[tool.poetry") {
        "uv pip install poetry poetry-plugin-export && poetry export --without-hashes -o /tmp/list.txt && uv pip install -r /tmp/list.txt && uv pip uninstall poetry poetry-plugin-export".into()
    } else if f.has("Pipfile") {
        "pip install -q --root-user-action=ignore pipenv && pipenv requirements > /tmp/list.txt && uv pip install -r /tmp/list.txt".into()
    } else {
        "uv pip install -r pyproject.toml".into()
    };
    let early: Vec<&str> = if nested {
        Vec::new()
    } else {
        [
            "requirements.txt",
            "uv.lock",
            "poetry.lock",
            "pyproject.toml",
            "Pipfile",
            "Pipfile.lock",
        ]
        .into_iter()
        .filter(|n| f.has(n))
        .collect()
    };
    let early: Vec<&str> = if list.is_some_and(|l| l.contains('/')) {
        Vec::new()
    } else {
        early
    };
    if early.is_empty() {
        text += &repo.copy_folder(&format!("--chown={USER} "));
    } else {
        let names: Vec<String> = early
            .iter()
            .map(|n| match repo.folder {
                "" => (*n).to_string(),
                folder => format!("{folder}/{n}"),
            })
            .chain(["./".into()])
            .collect();
        _ = writeln!(text, "COPY {}", Value::from(names));
    }
    let django = f.has("manage.py");
    let app = f
        .python
        .iter()
        .filter(|a| !a.file.contains("test"))
        .min_by_key(|a| {
            (
                a.class == "factory",
                a.file.split('/').count(),
                !matches!(
                    a.file.rsplit('/').next(),
                    Some("main.py" | "app.py" | "wsgi.py" | "server.py")
                ),
                a.file.clone(),
            )
        });
    let is_async = app.is_some_and(|a| {
        matches!(
            a.class.as_str(),
            "FastAPI" | "Starlette" | "Litestar" | "Quart" | "Sanic"
        ) || a.class == "factory"
            && ["fastapi", "starlette", "litestar", "quart"]
                .iter()
                .any(|p| uses(p))
    });
    let has_procfile = repo.procfile().is_some();
    let server = if has_procfile {
        None
    } else if django || app.is_some() && !is_async {
        Some("gunicorn")
    } else if is_async {
        Some("uvicorn")
    } else {
        None
    };
    let missing = server
        .filter(|s| !uses(s))
        .map(|s| format!(" && uv pip install {s}"))
        .unwrap_or_default();
    text += &run_with_env(
        "--mount=type=cache,target=/root/.cache/uv ",
        &format!("export UV_CACHE_DIR=/root/.cache/uv; {{ {install}; }}{missing}"),
    );
    if !early.is_empty() {
        text += &repo.copy_folder(&format!("--chown={USER} "));
    }
    let mut notes = Vec::new();
    let mut reads: Vec<&'static str> = Vec::new();
    let threads = "--threads 4 --access-logfile - --workers ${WEB_CONCURRENCY:-2}";
    let (name, command) = if django {
        text += "ARG OPENDEPLOY_ENV\n";
        text += &run_with_env(
            "",
            "export SECRET_KEY=\"${SECRET_KEY:-none}\" DJANGO_SECRET_KEY=\"${DJANGO_SECRET_KEY:-none}\"; python manage.py collectstatic --noinput || echo 'The static files were not collected.'",
        );
        if !uses("whitenoise") {
            notes.push("Django does not serve its CSS and pictures by itself when DEBUG is off. Add whitenoise to the project for that.".into());
        }
        notes.push("ALLOWED_HOSTS and CSRF_TRUSTED_ORIGINS in the Django settings must include the domain.".into());
        reads.extend(
            ["SECRET_KEY", "DJANGO_SECRET_KEY"]
                .into_iter()
                .filter(|v| f.variables.contains(*v)),
        );
        let wsgi = f.ending("wsgi.py").filter_map(|n| module(n)).next();
        let serve = match wsgi {
            Some(wsgi) => {
                format!("exec gunicorn {wsgi}:application --bind 0.0.0.0:{PORT} {threads}")
            }
            None => format!("exec python manage.py runserver 0.0.0.0:{PORT} --noreload"),
        };
        (
            "Django",
            format!("python manage.py migrate --noinput && {serve}"),
        )
    } else if uses("streamlit") {
        let file = main_file(
            repo,
            &[
                "streamlit_app.py",
                "app.py",
                "main.py",
                "Home.py",
                "src/app.py",
            ],
        )?;
        (
            "Streamlit",
            format!(
                "exec streamlit run {file} --server.port {PORT} --server.address 0.0.0.0 --server.headless true --browser.gatherUsageStats false"
            ),
        )
    } else if let Some(app) = app {
        let module = module(&app.file)?;
        let name = match app.class.as_str() {
            "factory" => {
                if is_async {
                    "FastAPI"
                } else {
                    "Flask"
                }
            }
            "Dash" => "Dash",
            other => [
                "FastAPI",
                "Flask",
                "Starlette",
                "Litestar",
                "Quart",
                "Sanic",
            ]
            .into_iter()
            .find(|n| *n == other)
            .unwrap_or("Python"),
        };
        if is_async {
            let factory = if app.class == "factory" {
                "--factory "
            } else {
                ""
            };
            (
                name,
                format!(
                    "exec uvicorn {factory}{module}:{} --host 0.0.0.0 --port {PORT} --proxy-headers --forwarded-allow-ips '*'",
                    app.variable.trim_end_matches("()")
                ),
            )
        } else {
            let target = if app.class == "Dash" {
                format!("{}.server", app.variable)
            } else {
                app.variable.clone()
            };
            (
                name,
                format!("exec gunicorn '{module}:{target}' --bind 0.0.0.0:{PORT} {threads}"),
            )
        }
    } else {
        let file = main_file(
            repo,
            &[
                "main.py",
                "app.py",
                "server.py",
                "run.py",
                "bot.py",
                "index.py",
                "src/main.py",
                "src/app.py",
                "app/main.py",
            ],
        );
        if file.is_none() && !has_procfile {
            return None;
        }
        (
            if uses("gradio") { "Gradio" } else { "Python" },
            format!("exec python {}", file.unwrap_or("main.py")),
        )
    };
    _ = writeln!(
        text,
        "RUN chown {USER} /app\nFROM base\nCOPY --from=build /venv /venv\nCOPY --from=build /app /app"
    );
    if uses("gradio") {
        _ = writeln!(
            text,
            "ENV GRADIO_SERVER_NAME=0.0.0.0 GRADIO_SERVER_PORT={PORT}"
        );
    }
    let command = repo.procfile().unwrap_or(command);
    text += &repo.drop_rights(USER);
    _ = writeln!(
        text,
        "EXPOSE {PORT}\nCMD [\"sh\", \"-c\", {}]",
        json(&command)
    );
    let mut recipe = repo.named(name, text);
    recipe.notes = notes;
    recipe.reads = reads;
    Some(recipe)
}

struct Regex(&'static str);

impl Regex {
    fn found(&self, text: &str) -> bool {
        regex::Regex::new(self.0)
            .expect("valid regex")
            .is_match(text)
    }
}

fn main_file<'a>(repo: &Repo, names: &[&'a str]) -> Option<&'a str> {
    names.iter().copied().find(|n| repo.files.has(n))
}

/// A script that needs no packages.
pub(super) fn python_file(repo: &Repo) -> Option<Recipe> {
    let file = main_file(repo, &["main.py", "app.py", "server.py", "bot.py"])?;
    Some(repo.named(
        "Python",
        format!(
            "FROM python:3.13-slim\nWORKDIR /app\nENV PORT={PORT} HOST=0.0.0.0 PYTHONUNBUFFERED=1 HOME=/tmp\n{}{}EXPOSE {PORT}\nCMD [\"python\", \"{file}\"]\n",
            repo.copy_folder(&format!("--chown={USER} ")),
            repo.drop_rights(USER)
        ),
    ))
}

pub(super) fn deno(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    let config = ["deno.json", "deno.jsonc"].into_iter().find(|n| f.has(n));
    let file = main_file(
        repo,
        &[
            "main.ts",
            "server.ts",
            "mod.ts",
            "index.ts",
            "main.tsx",
            "src/main.ts",
            "main.js",
        ],
    );
    if config.is_none() && file.is_none() {
        return None;
    }
    let task = config.is_some_and(|c| Regex(r#""start"\s*:"#).found(f.text(c)));
    let (cache, command) = match (file, task) {
        (Some(file), false) => (
            format!("RUN deno cache {file}\n"),
            format!("exec deno run -A {file}"),
        ),
        (_, true) => (String::new(), "exec deno task start".into()),
        (None, false) => return None,
    };
    let build = if config.is_some_and(|c| Regex(r#""build"\s*:"#).found(f.text(c))) {
        run_with_env("", "deno task build")
    } else {
        String::new()
    };
    Some(repo.named(
        "Deno",
        format!(
            "FROM denoland/deno:latest\nWORKDIR /app\nENV PORT={PORT} DENO_DIR=/deno-dir HOME=/tmp\n{}ARG OPENDEPLOY_ENV\nRUN deno install || true\n{cache}{build}RUN mkdir -p /deno-dir && chown -R {USER} /deno-dir /app\n{}EXPOSE {PORT}\nCMD [\"sh\", \"-c\", {}]\n",
            repo.copy_folder(&format!("--chown={USER} ")),
            repo.drop_rights(USER),
            json(&command)
        ),
    ))
}

pub(super) fn hugo(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    let content = f.names.iter().any(|n| n.starts_with("content/"));
    let known = f.has("hugo.toml")
        || f.has("hugo.yaml")
        || f.has("hugo.json")
        || f.has("config.toml") && content;
    known.then(|| {
        let build = format!(
            "FROM ghcr.io/gohugoio/hugo:latest AS build\nUSER root\nWORKDIR /src\n{}RUN hugo --minify --destination /site\n",
            repo.copy_folder("")
        );
        repo.site("Hugo", &build, false)
    })
}

pub(super) fn html(repo: &Repo) -> Option<Recipe> {
    let f = &repo.files;
    let publish = repo.choices.publish.trim_matches('/');
    let folder = [
        publish, "", "public", "dist", "build", "site", "www", "src", "html", "out",
    ]
    .into_iter()
    .find(|d| match *d {
        "" => f.has("index.html"),
        d => f.has(&format!("{d}/index.html")),
    });
    let folder = folder.or_else(|| {
        // Pages without a start page are still worth showing.
        f.names
            .iter()
            .any(|n| !n.contains('/') && n.ends_with(".html"))
            .then_some("")
    })?;
    let from: Vec<&str> = [repo.folder, folder]
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect();
    let from = format!("{}/", from.join("/"));
    let from = if from == "/" { "./".into() } else { from };
    let build = format!(
        "FROM alpine:3 AS build\nCOPY [{}, \"/site/\"]\nRUN rm -rf /site/{DIR} /site/.env /site/node_modules\n",
        json(&from)
    );
    Some(repo.site("Static files", &build, false))
}
