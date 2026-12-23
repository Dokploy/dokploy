//! Which databases, secrets and addresses a repository expects in its variables.

use std::collections::BTreeSet;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use regex::Regex;

use super::{Files, Recipe, first, words};
use crate::envs;
use crate::util::random;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Database {
    Postgres,
    /// MariaDB, which needs a fraction of the memory of MySQL.
    Mysql,
    Mongo,
    Redis,
}

impl Database {
    pub fn slug(self) -> &'static str {
        match self {
            Self::Postgres => "postgres",
            Self::Mysql => "mariadb",
            Self::Mongo => "mongo",
            Self::Redis => "redis",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Postgres => "PostgreSQL",
            Self::Mysql => "MariaDB",
            Self::Mongo => "MongoDB",
            Self::Redis => "Redis",
        }
    }

    /// Small images, so that they fit on a small server.
    pub fn image(self) -> &'static str {
        match self {
            Self::Postgres => "postgres:18-alpine",
            Self::Mysql => "mariadb:11",
            Self::Mongo => "mongo:8",
            Self::Redis => "redis:8-alpine",
        }
    }

    fn of_scheme(address: &str) -> Option<Self> {
        let scheme = address.split_once("://")?.0;
        match scheme.split('+').next().unwrap_or("") {
            "postgres" | "postgresql" => Some(Self::Postgres),
            "mysql" | "mariadb" => Some(Self::Mysql),
            "mongodb" => Some(Self::Mongo),
            "redis" | "rediss" => Some(Self::Redis),
            _ => None,
        }
    }
}

/// How to reach a database that was made for the application.
pub struct Link {
    pub host: String,
    pub user: String,
    pub password: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Part {
    Url(String),
    Jdbc,
    DotNet,
    Host,
    Port,
    User,
    Password,
    Name,
    Fixed(&'static str),
}

#[derive(Debug, Default)]
pub struct Wants {
    pub databases: Vec<(Database, Vec<(String, Part)>)>,
    /// Variables with the values made for them.
    pub secrets: Vec<(String, String)>,
    /// Variables that take the public address of the application.
    pub addresses: Vec<String>,
    /// Variables that only a person can fill in.
    pub open: Vec<String>,
    pub notes: Vec<String>,
}

const DRIVERS: [(Database, &[&str]); 4] = [
    (
        Database::Postgres,
        &[
            "\"pg\"",
            "\"postgres\"",
            "psycopg",
            "psycopg2",
            "psycopg2-binary",
            "asyncpg",
            "lib/pq",
            "jackc/pgx",
            "driver/postgres",
            "tokio-postgres",
            "Npgsql",
            "Npgsql.EntityFrameworkCore.PostgreSQL",
            "Aspire.Npgsql",
            "org.postgresql",
            "'pg'",
            "postgresql",
        ],
    ),
    (
        Database::Mysql,
        &[
            "\"mysql\"",
            "\"mysql2\"",
            "'mysql2'",
            "mysqlclient",
            "pymysql",
            "PyMySQL",
            "aiomysql",
            "asyncmy",
            "go-sql-driver/mysql",
            "driver/mysql",
            "Pomelo.EntityFrameworkCore.MySql",
            "MySql.Data",
            "MySqlConnector",
            "mysql-connector-j",
            "mysql-connector-java",
            "\"mariadb\"",
        ],
    ),
    (
        Database::Mongo,
        &[
            "\"mongoose\"",
            "\"mongodb\"",
            "pymongo",
            "motor",
            "beanie",
            "mongoengine",
            "mongo-driver",
            "MongoDB.Driver",
            "mongoid",
            "data-mongodb",
            "mongodb/laravel-mongodb",
        ],
    ),
    (
        Database::Redis,
        &[
            "\"redis\"",
            "\"ioredis\"",
            "\"bullmq\"",
            "\"bull\"",
            "\"connect-redis\"",
            "django-redis",
            "redis",
            "go-redis",
            "redis/go-redis",
            "StackExchange.Redis",
            "'redis'",
            "sidekiq",
            "'sidekiq'",
            "predis/predis",
            "data-redis",
            "laravel/horizon",
        ],
    ),
];

const MANIFESTS: [&str; 13] = [
    "package.json",
    "pyproject.toml",
    "Pipfile",
    "go.mod",
    "Cargo.toml",
    "composer.json",
    "Gemfile",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "schema.prisma",
    ".csproj",
    ".fsproj",
];
const EXAMPLES: [&str; 5] = [
    ".env.example",
    ".env.sample",
    ".env.template",
    ".env.dist",
    "env.example",
];

/// Names whose value belongs to the platform or that every tool reads.
const COMMON: &str = r"^(?:NODE_ENV|ENV|ENVIRONMENT|APP_ENV|PORT|HOST|HOSTNAME|HOME|PATH|PWD|USER|CI|DEBUG|LOG_LEVEL|LOG_CHANNEL|TZ|LANG|SHELL|TMPDIR|MODE|DEV|PROD|SSR|BASE_URL|VERCEL|NETLIFY|ANALYZE|GITHUB_.*|VERCEL_.*|NETLIFY_.*|npm_.*|NEXT_RUNTIME|NEXT_PHASE|APP_NAME|APP_DEBUG|HTTP_PROXY|HTTPS_PROXY|NO_PROXY)$";

fn matches(pattern: &str, text: &str) -> bool {
    Regex::new(pattern).expect("valid regex").is_match(text)
}

/// The kind of database a variable names, if any, and which part of the connection it is.
fn part(name: &str) -> Option<(Option<Database>, Part)> {
    let url = r"(?:URL|URI|DSN|CONNECTION|CONNECTION_STRING|CONN_STR|PRISMA_URL|URL_NON_POOLING|DIRECT_URL|URL_UNPOOLED)";
    let any = Part::Url(String::new());
    if matches(
        &format!(r"^(?:POSTGRES|POSTGRESQL|PG|PSQL)_?(?:DB_|DATABASE_)?{url}$"),
        name,
    ) {
        return Some((Some(Database::Postgres), any));
    }
    if matches(
        &format!(r"^(?:MYSQL|MARIADB)_?(?:DB_|DATABASE_)?{url}$"),
        name,
    ) {
        return Some((Some(Database::Mysql), any));
    }
    if matches(
        &format!(r"^(?:DB_|DATABASE_)?(?:MONGO|MONGODB|MONGOOSE)(?:_DB|_DATABASE)?_?{url}$"),
        name,
    ) {
        return Some((Some(Database::Mongo), any));
    }
    if matches(
        &format!(r"^(?:[A-Z]+_)?REDIS_?{url}$|^CELERY_(?:BROKER_URL|RESULT_BACKEND)$|^KV_URL$"),
        name,
    ) {
        return Some((Some(Database::Redis), any));
    }
    if matches(
        r"^(?:DB|DATABASE|SQL|APP_DB|SQLALCHEMY_DATABASE)_(?:URL|URI|DSN|CONNECTION_STRING|DIRECT_URL|URL_UNPOOLED)$|^DIRECT_URL$|^DIRECT_DATABASE_URL$|^SHADOW_DATABASE_URL$",
        name,
    ) {
        return (name != "SHADOW_DATABASE_URL").then_some((None, any));
    }
    let (kind, rest) = [
        ("REDIS", Some(Database::Redis)),
        ("POSTGRESQL", Some(Database::Postgres)),
        ("POSTGRES", Some(Database::Postgres)),
        ("PG", Some(Database::Postgres)),
        ("MYSQL", Some(Database::Mysql)),
        ("MARIADB", Some(Database::Mysql)),
        ("MONGODB", Some(Database::Mongo)),
        ("MONGO", Some(Database::Mongo)),
        ("DATABASE", None),
        ("TYPEORM", None),
        ("DB", None),
    ]
    .into_iter()
    .find_map(|(start, kind)| {
        let rest = name.strip_prefix(start)?;
        let short = matches!(start, "PG" | "MYSQL");
        rest.strip_prefix('_')
            .or(short.then_some(rest))
            .map(|rest| (kind, rest))
    })?;
    let part = match rest {
        "HOST" | "HOSTNAME" | "SERVER" | "ADDRESS" => Part::Host,
        "PORT" => Part::Port,
        "USER" | "USERNAME" => Part::User,
        "PASS" | "PASSWORD" | "PASSWD" | "PWD" => Part::Password,
        "NAME" | "DATABASE" | "DB" | "DBNAME" | "DB_NAME" if kind != Some(Database::Redis) => {
            Part::Name
        }
        "SSL" | "SSL_ENABLED" | "USE_SSL" | "TLS" => Part::Fixed("false"),
        "CONNECTION" | "DIALECT" | "TYPE" | "CLIENT" | "DRIVER" | "PROVIDER" => Part::Fixed(""),
        _ => return None,
    };
    Some((kind, part))
}

fn is_own_secret(name: &str) -> bool {
    matches(
        r"^(?:(?:JWT|SESSION|AUTH|NEXTAUTH|BETTER_AUTH|COOKIE|TOKEN|PAYLOAD|CSRF|JWT_ACCESS|JWT_REFRESH|JWT_AUTH|ACCESS_TOKEN|REFRESH_TOKEN|ACCESS|REFRESH|EXPRESS_SESSION|IRON_SESSION|ADMIN_JWT|API_TOKEN|TRANSFER_TOKEN)_(?:SECRET|SECRET_KEY|SALT)|(?:DJANGO_|FLASK_|APP_)?SECRET_KEY|SECRET_KEY_BASE|SECRET|JWT_KEY|JWT_ACCESS_TOKEN_SECRET|JWT_REFRESH_TOKEN_SECRET|APP_KEY)$",
        name,
    )
}

fn is_own_address(name: &str) -> bool {
    matches(
        r"^(?:(?:APP|NEXTAUTH|BETTER_AUTH|AUTH|SITE|PUBLIC_SITE|PUBLIC_APP|SERVER|WEB|PAYLOAD_PUBLIC_SERVER)_URL|(?:NEXT_PUBLIC|NUXT_PUBLIC|VITE)_(?:APP|SITE|BASE|WEB)_URL|NEXT_PUBLIC_URL|NEXT_PUBLIC_SERVER_URL|ORIGIN)$",
        name,
    )
}

fn secret(name: &str) -> String {
    if name == "APP_KEY" {
        let bytes: [u8; 32] = std::array::from_fn(|_| rand::random());
        return format!("base64:{}", STANDARD.encode(bytes));
    }
    random(48)
}

impl Wants {
    /// `set` are the variables that the application has already.
    pub fn read(all: &Files, recipe: &Recipe, set: &[(String, String)]) -> Self {
        let own = all.within(&recipe.folder);
        let shared =
            !recipe.folder.is_empty() && !own.has("package-lock.json") && all.has("package.json");
        let scope = if shared { all } else { &own };
        let mut wants = Self::default();

        let mut packages = String::new();
        for name in &scope.names {
            let file = name.rsplit('/').next().unwrap_or(name);
            if MANIFESTS.iter().any(|m| file.ends_with(m))
                || file.contains("requirements") && file.ends_with(".txt")
            {
                packages += scope.text(name);
                packages.push('\n');
            }
        }
        let examples: Vec<(String, String)> = EXAMPLES
            .iter()
            .flat_map(|n| [own.text(n), all.text(n)])
            .flat_map(envs::parse)
            .collect();
        let example = |name: &str| {
            examples
                .iter()
                .find(|(k, _)| k == name)
                .map_or("", |(_, v)| v.as_str())
        };
        let mut known: BTreeSet<String> = own.variables.iter().cloned().collect();
        known.extend(examples.iter().map(|(k, _)| k.clone()));
        known.extend(recipe.reads.iter().map(ToString::to_string));
        for schema in scope.ending("schema.prisma") {
            let text = scope.text(schema);
            let names = Regex::new(r#"env\("([A-Z0-9_]+)"\)"#).unwrap();
            known.extend(names.captures_iter(text).map(|c| c[1].to_string()));
            if !words(text, &["env"]) && text.contains("datasource") {
                known.insert("DATABASE_URL".into());
            }
        }
        let has = |name: &str| set.iter().any(|(k, v)| k == name && !v.is_empty());

        let laravel = recipe.name == "Laravel";
        let provider = scope.ending("schema.prisma").find_map(|n| {
            first(
                r#"(?s)datasource\s+\w+\s*\{[^}]*?provider\s*=\s*"(\w+)""#,
                scope.text(n),
            )
        });
        // What the project says about its main database counts more than the drivers it includes.
        let stated = match provider.as_deref() {
            Some("postgresql" | "postgres") => Some(Database::Postgres),
            Some("mysql") => Some(Database::Mysql),
            Some("mongodb") => Some(Database::Mongo),
            _ if laravel => Some(match example("DB_CONNECTION") {
                "mysql" | "mariadb" => Database::Mysql,
                "mongodb" => Database::Mongo,
                _ => Database::Postgres,
            }),
            _ => ["DATABASE_URL", "DB_URL", "DATABASE_URI", "DB_URI"]
                .iter()
                .find_map(|n| Database::of_scheme(example(n))),
        };
        let file_based = provider.as_deref() == Some("sqlite")
            || provider.is_none()
                && !laravel
                && (example("DATABASE_URL").starts_with("file:")
                    || example("DATABASE_URL").starts_with("sqlite"));
        let drivers = |kind: Database| {
            let names = DRIVERS
                .iter()
                .find(|(k, _)| *k == kind)
                .map_or(&[][..], |(_, n)| *n);
            names.iter().any(|n| match n.starts_with(['"', '\'']) {
                true => packages.contains(n),
                false => words(&packages, &[n]),
            })
        };
        let main = stated.or_else(|| {
            [Database::Postgres, Database::Mysql, Database::Mongo]
                .into_iter()
                .find(|k| drivers(*k))
        });
        let main = main.filter(|_| !file_based);
        if file_based
            || !laravel
                && main.is_none()
                && (words(
                    &packages,
                    &[
                        "better-sqlite3",
                        "sqlite3",
                        "go-sqlite3",
                        "Microsoft.EntityFrameworkCore.Sqlite",
                    ],
                ))
        {
            wants.notes.push("The application keeps its data in a SQLite file. Add a volume for the folder of that file, because everything else in the container is gone after the next deployment.".into());
        }
        if words(&packages, &["Microsoft.EntityFrameworkCore.SqlServer"]) {
            wants.notes.push("The application uses Microsoft SQL Server, which is not set up by itself because it needs 2 GB of memory. Set its connection string in the variables.".into());
        }

        let mut kinds: Vec<Database> = main.into_iter().collect();
        for kind in [Database::Mongo, Database::Redis] {
            if !kinds.contains(&kind) && drivers(kind) && !(kind == Database::Mongo && file_based) {
                kinds.push(kind);
            }
        }
        for kind in kinds {
            let mut parts = Vec::new();
            let mut done = false;
            for name in &known {
                let Some((named, mut part)) = part(name) else {
                    continue;
                };
                if named.unwrap_or(main.unwrap_or(kind)) != kind {
                    continue;
                }
                if has(name) {
                    done |= matches!(part, Part::Url(_) | Part::Host);
                    continue;
                }
                if let Part::Url(scheme) = &mut part {
                    *scheme = example(name)
                        .split_once("://")
                        .map(|(s, _)| s.to_string())
                        .filter(|_| Database::of_scheme(example(name)) == Some(kind))
                        .unwrap_or_default();
                }
                if part == Part::Fixed("") {
                    part = Part::Fixed(match (kind, laravel) {
                        (Database::Postgres, true) => "pgsql",
                        (Database::Postgres, false) => "postgres",
                        (Database::Mysql, _) => "mysql",
                        _ => continue,
                    });
                }
                parts.push((name.clone(), part));
            }
            if recipe.name == "Spring Boot" && matches!(kind, Database::Postgres | Database::Mysql)
            {
                done |= has("SPRING_DATASOURCE_URL");
                parts.extend([
                    ("SPRING_DATASOURCE_URL".into(), Part::Jdbc),
                    ("SPRING_DATASOURCE_USERNAME".into(), Part::User),
                    ("SPRING_DATASOURCE_PASSWORD".into(), Part::Password),
                ]);
            }
            if recipe.name == "Spring Boot"
                && known.contains("SPRING_DATA_REDIS_HOST")
                && kind == Database::Redis
            {
                parts.extend([
                    ("SPRING_DATA_REDIS_HOST".into(), Part::Host),
                    ("SPRING_DATA_REDIS_PORT".into(), Part::Port),
                    ("SPRING_DATA_REDIS_PASSWORD".into(), Part::Password),
                ]);
            }
            if known.contains("SPRING_DATA_MONGODB_URI") && kind == Database::Mongo {
                parts.push(("SPRING_DATA_MONGODB_URI".into(), Part::Url(String::new())));
            }
            for name in own.ending("appsettings.json") {
                let settings = own.json(name);
                for (key, _) in settings["ConnectionStrings"]
                    .as_object()
                    .into_iter()
                    .flatten()
                {
                    let cache = matches(r"(?i)redis|cache", key);
                    let variable = format!("ConnectionStrings__{key}");
                    if cache == (kind == Database::Redis) && matches(r"^[A-Za-z0-9_]+$", key) {
                        done |= has(&variable);
                        parts.push((variable, Part::DotNet));
                    }
                }
            }
            if done {
                continue;
            }
            if parts
                .iter()
                .any(|(_, p)| matches!(p, Part::Url(_) | Part::Host | Part::Jdbc | Part::DotNet))
            {
                wants.databases.push((kind, parts));
            } else {
                wants.notes.push(format!("The code includes {}, but no variable for its address was found. If you need one, add it under Databases and set the variables.", kind.label()));
            }
        }

        for name in known.iter().filter(|n| !has(n)) {
            let handled = wants
                .databases
                .iter()
                .any(|(_, parts)| parts.iter().any(|(n, _)| n == name));
            if is_own_secret(name) {
                wants.secrets.push((name.clone(), secret(name)));
            } else if is_own_address(name) {
                wants.addresses.push(name.clone());
            } else if !handled && !matches(COMMON, name) && part(name).is_none() {
                let listed = examples.iter().any(|(k, _)| k == name);
                if if examples.is_empty() {
                    matches(
                        r"(?:KEY|SECRET|TOKEN|PASSWORD|DSN|CLIENT_ID|_URL|_URI)$",
                        name,
                    )
                } else {
                    listed && example(name).is_empty()
                        || listed && matches(r"(?i)your|xxx|change|<|\.\.\.", example(name))
                } {
                    wants.open.push(name.clone());
                }
            }
        }
        if known.contains("AUTH_SECRET")
            && packages.contains("\"next-auth\"")
            && !has("AUTH_TRUST_HOST")
        {
            wants
                .secrets
                .push(("AUTH_TRUST_HOST".into(), "true".into()));
        }
        wants
    }
}

/// The variables that connect the application to a database.
pub fn fill(
    kind: Database,
    parts: &[(String, Part)],
    link: &Link,
    go: bool,
) -> Vec<(String, String)> {
    let Link {
        host,
        user,
        password,
        name,
    } = link;
    let port = match kind {
        Database::Postgres => "5432",
        Database::Mysql => "3306",
        Database::Mongo => "27017",
        Database::Redis => "6379",
    };
    let of = |part: &Part| match part {
        Part::Url(scheme) => {
            let or = |default: &str| {
                if scheme.is_empty() {
                    default.to_string()
                } else {
                    scheme.clone()
                }
            };
            match kind {
                Database::Postgres => format!(
                    "{}://{user}:{password}@{host}:{port}/{name}{}",
                    or("postgresql"),
                    if go { "?sslmode=disable" } else { "" }
                ),
                Database::Mysql if go => {
                    format!("{user}:{password}@tcp({host}:{port})/{name}?parseTime=true")
                }
                Database::Mysql => {
                    format!("{}://{user}:{password}@{host}:{port}/{name}", or("mysql"))
                }
                Database::Mongo => {
                    format!("mongodb://{user}:{password}@{host}:{port}/{name}?authSource=admin")
                }
                Database::Redis => format!("redis://default:{password}@{host}:{port}"),
            }
        }
        Part::Jdbc => format!(
            "jdbc:{}://{host}:{port}/{name}",
            if kind == Database::Mysql {
                "mysql"
            } else {
                "postgresql"
            }
        ),
        Part::DotNet => match kind {
            Database::Postgres => format!(
                "Host={host};Port={port};Database={name};Username={user};Password={password}"
            ),
            Database::Mysql => {
                format!("Server={host};Port={port};Database={name};User={user};Password={password}")
            }
            Database::Mongo => {
                format!("mongodb://{user}:{password}@{host}:{port}/{name}?authSource=admin")
            }
            Database::Redis => format!("{host}:{port},password={password}"),
        },
        Part::Host => host.clone(),
        Part::Port => port.into(),
        Part::User => user.clone(),
        Part::Password => password.clone(),
        Part::Name => name.clone(),
        Part::Fixed(text) => (*text).into(),
    };
    parts
        .iter()
        .map(|(name, part)| (name.clone(), of(part)))
        .collect()
}
