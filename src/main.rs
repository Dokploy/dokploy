mod access;
mod account;
mod ai;
mod api;
mod api_files;
mod api_keys;
mod api_more;
mod api_people;
mod api_servers;
mod api_services;
mod api_update;
mod apps;
mod archive;
mod auth;
mod auto;
mod backups;
mod build;
mod bulk;
mod certs;
mod checks;
mod compose;
mod compose_file;
mod copies;
mod crypto;
mod databases;
mod dns;
mod docker;
mod domains;
mod envs;
mod error;
mod exec;
mod files;
mod firewall;
mod git;
mod health;
mod home;
mod icons;
mod jobs;
mod keys;
mod launch;
mod logs;
mod members;
mod migrate;
mod monitor;
mod mounts;
mod networks;
mod nodes;
mod notify;
mod orgs;
mod overview;
mod packages;
mod passkeys;
mod patches;
mod previews;
mod projects;
mod quick_connect;
mod registries;
mod requests;
mod resources;
mod runs;
mod schedules;
mod search;
mod self_backup;
mod servers;
mod services;
mod setup;
mod storage;
mod swarm;
mod swarm_settings;
mod tags;
mod telemetry;
mod templates;
mod terminal;
mod traefik;
mod transfer;
mod tunnel;
mod two_factor;
mod ui;
mod update;
mod uploads;
mod util;
mod vaults;
mod volumes;
mod web_files;
mod webhook;

use std::net::SocketAddr;

use anyhow::{Context, Result};
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::extract::connect_info::IntoMakeServiceWithConnectInfo;
use axum::http::header;
use axum::middleware;
use axum::response::Redirect;
use axum::routing::{MethodRouter, get, post};
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;

#[derive(Clone)]
pub struct App {
    pub pool: PgPool,
    pub jobs: jobs::Jobs,
    pub logins: auth::LoginLimiter,
    pub two_factor: two_factor::Pending,
    pub busy: swarm::Busy,
    pub waiting: webhook::Waiting,
    pub builds: jobs::Queues,
    pub passkeys: passkeys::Challenges,
}

#[tokio::main]
async fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(result) = archive::command(&args) {
        return result;
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,sqlx::postgres::notice=warn".into()),
        )
        .init();

    crypto::init();
    let url = std::env::var("DATABASE_URL").context("DATABASE_URL is not set")?;
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&url)
        .await
        .context("could not connect to PostgreSQL")?;
    migrate::run(&pool).await?;
    if let Some(command) = args.first() {
        return account::command(&pool, command, args.get(1).map(String::as_str)).await;
    }

    if let Err(e) = keys::protect_existing(&pool).await {
        tracing::warn!("The SSH keys in the database stay as they are: {e:#}");
    }
    let app = App {
        pool,
        jobs: Default::default(),
        logins: Default::default(),
        two_factor: Default::default(),
        busy: Default::default(),
        waiting: Default::default(),
        builds: Default::default(),
        passkeys: Default::default(),
    };
    jobs::mark_interrupted(&app).await?;
    tokio::spawn(runs::scheduler(app.clone()));
    tokio::spawn(monitor::watch(app.clone()));

    if exec::has_machine()
        && let Err(e) = traefik::refresh_panel(&app).await
    {
        tracing::warn!("the domain of this panel was not checked: {e:?}");
    }

    let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".into());
    let port: u16 = match std::env::var("PORT") {
        Ok(port) => port.parse().context("PORT is not a port")?,
        Err(_) => 3000,
    };
    let listener = tokio::net::TcpListener::bind(format!("{host}:{port}")).await?;
    if let Err(e) = notify::started(&app).await {
        tracing::warn!("nobody was told about the start: {e:?}");
    }
    tracing::info!("listening on http://{}", listener.local_addr()?);
    if let Ok(Some(link)) = auth::setup_link(&app).await {
        tracing::info!("Create the owner account at http://localhost:{port}{link}");
    }
    let service = router(app).into_make_service_with_connect_info::<SocketAddr>();
    if listener.local_addr()?.ip().is_loopback() {
        tokio::spawn(serve_docker(port, service.clone()));
    }
    axum::serve(listener, service).await?;
    Ok(())
}

/// Traefik runs in a container and cannot reach the loopback address, so a panel that is closed to
/// the network also listens where only containers of this machine arrive.
async fn serve_docker(port: u16, service: IntoMakeServiceWithConnectInfo<Router, SocketAddr>) {
    const GATEWAY: &str =
        "docker network inspect bridge --format '{{range .IPAM.Config}}{{.Gateway}} {{end}}'";
    loop {
        let found = exec::Target::Local.root(GATEWAY).await;
        let gateway = found.ok().and_then(|o| {
            o.stdout
                .split_whitespace()
                .find_map(|ip| ip.parse::<std::net::Ipv4Addr>().ok())
        });
        if let Some(ip) = gateway
            && let Ok(listener) = tokio::net::TcpListener::bind((ip, port)).await
        {
            tracing::info!("listening on http://{ip}:{port} for the web server in Docker");
            if let Err(e) = axum::serve(listener, service.clone()).await {
                tracing::warn!("no longer listening on {ip}: {e}");
            }
        }
        // Docker may start later than this program, or get installed by it.
        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
    }
}

fn asset(kind: &'static str, content: &'static [u8]) -> MethodRouter<App> {
    let head = [
        (header::CONTENT_TYPE, kind),
        (header::CACHE_CONTROL, "public, max-age=3600"),
    ];
    get(move || async move { (head, content) })
}

async fn start(user: auth::User) -> Redirect {
    Redirect::to(match user.role.as_str() {
        "owner" | "admin" | "member" => "/home",
        _ => "/account",
    })
}

fn router(app: App) -> Router {
    Router::new()
        .route("/", get(start))
        .route("/health", get(|| async { "ok" }))
        .route(
            "/style.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("../assets/style.css"),
                )
            }),
        )
        .route(
            "/app.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../assets/app.js"),
                )
            }),
        )
        .route(
            "/theme.js",
            asset("text/javascript", include_bytes!("../assets/theme.js")),
        )
        .route(
            "/sprite.svg",
            asset(
                "image/svg+xml",
                include_bytes!("../assets/icons/sprite.svg"),
            ),
        )
        .route(
            "/opendeploy.svg",
            asset(
                "image/svg+xml",
                include_bytes!("../assets/icons/opendeploy.svg"),
            ),
        )
        .route(
            "/inter-latin.woff2",
            asset(
                "font/woff2",
                include_bytes!("../assets/fonts/inter-latin.woff2"),
            ),
        )
        .route(
            "/inter-latin-ext.woff2",
            asset(
                "font/woff2",
                include_bytes!("../assets/fonts/inter-latin-ext.woff2"),
            ),
        )
        .route("/home", get(home::show))
        .route("/setup", get(auth::setup_form).post(auth::setup))
        .route("/login", get(auth::login_form).post(auth::login))
        .route("/login/passkey/start", post(passkeys::ask_login))
        .route("/login/passkey", post(passkeys::login))
        .route("/account/passkeys/start", post(passkeys::begin))
        .route("/account/passkeys", post(passkeys::finish))
        .route("/account/passkeys/delete", post(passkeys::delete))
        .route(
            "/login/code",
            get(two_factor::code_form).post(two_factor::check_code),
        )
        .route("/logout", post(auth::logout))
        .route(
            "/invitation",
            get(members::invitation).post(members::register),
        )
        .route("/invitation/accept", post(members::accept))
        .route("/members", get(members::list).post(members::invite))
        .route("/members/create", post(members::create))
        .route("/members/invitations/send", post(members::send_invitation))
        .route("/members/invitations/delete", post(members::uninvite))
        .route(
            "/members/{id}",
            get(members::show).post(members::set_rights),
        )
        .route("/members/{id}/role", post(members::set_role))
        .route("/members/{id}/delete", post(members::remove))
        .route("/account", get(account::show).post(account::update))
        .route("/account/sessions", get(account::sessions))
        .route("/account/sessions/end", post(account::end_session))
        .route("/account/password", post(account::set_password))
        .route("/account/two-factor", post(two_factor::begin))
        .route("/account/two-factor/confirm", post(two_factor::confirm))
        .route("/account/two-factor/codes", post(two_factor::new_codes))
        .route("/account/two-factor/disable", post(two_factor::disable))
        .route(
            "/account/api-keys",
            get(api_keys::list).post(api_keys::create),
        )
        .route("/account/api-keys/delete", post(api_keys::delete))
        .route(
            "/api/application.dropDeployment",
            post(api_files::deploy).layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/docker.uploadFileToContainer",
            post(api_files::to_container).layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/{operation}",
            get(api::read)
                .post(api::write)
                .layer(DefaultBodyLimit::max(api::BODY_LIMIT)),
        )
        .route("/organizations", get(orgs::list).post(orgs::create))
        .route("/organizations/default", post(orgs::default))
        .route("/organizations/switch", post(orgs::switch))
        .route("/organizations/{id}/rename", post(orgs::rename))
        .route("/organizations/{id}/icon/image", get(icons::logo))
        .route(
            "/organizations/{id}/icon/upload",
            post(icons::upload_logo).layer(DefaultBodyLimit::max(icons::UPLOAD_LIMIT)),
        )
        .route("/organizations/{id}/icon/remove", post(icons::remove_logo))
        .route(
            "/applications/{id}/icon",
            get(icons::application::page).post(icons::application::choose),
        )
        .route(
            "/applications/{id}/icon/image",
            get(icons::application::show),
        )
        .route(
            "/applications/{id}/icon/upload",
            post(icons::application::upload).layer(DefaultBodyLimit::max(icons::UPLOAD_LIMIT)),
        )
        .route(
            "/compose/{id}/icon",
            get(icons::compose::page).post(icons::compose::choose),
        )
        .route("/compose/{id}/icon/image", get(icons::compose::show))
        .route(
            "/compose/{id}/icon/upload",
            post(icons::compose::upload).layer(DefaultBodyLimit::max(icons::UPLOAD_LIMIT)),
        )
        .route("/organizations/{id}/delete", post(orgs::delete))
        .route("/notifications", get(notify::list))
        .route(
            "/notifications/new/{kind}",
            get(notify::new).post(notify::create),
        )
        .route(
            "/notifications/{id}",
            get(notify::show).post(notify::update),
        )
        .route("/notifications/{id}/test", post(notify::test))
        .route("/notifications/{id}/delete", post(notify::delete))
        .route(
            "/servers/{id}/monitoring",
            get(monitor::server).post(monitor::save_limits),
        )
        .route("/servers/{id}/monitoring/delete", post(monitor::turn_off))
        .route("/applications/{id}/monitoring", get(monitor::application))
        .route("/compose/{id}/monitoring", get(monitor::compose_service))
        .route("/databases/{kind}/{id}/monitoring", get(monitor::database))
        .route("/ssh-keys", get(keys::list).post(keys::create))
        .route("/ssh-keys/{id}", post(keys::rename))
        .route("/ssh-keys/{id}/delete", post(keys::delete))
        .route("/servers", get(servers::list).post(servers::create))
        .route(
            "/servers/quick-connect",
            post(quick_connect::connect).layer(DefaultBodyLimit::max(16384)),
        )
        .route(
            "/servers/quick-connect/check",
            post(quick_connect::check).layer(DefaultBodyLimit::max(16384)),
        )
        .route("/servers/{id}/disconnect", post(quick_connect::disconnect))
        .route("/servers/{id}/mode", post(quick_connect::set_mode))
        .route("/servers/{id}/rotate-key", post(quick_connect::rotate))
        .route("/servers/{id}", get(servers::overview))
        .route(
            "/servers/{id}/settings",
            get(servers::settings).post(servers::update),
        )
        .route(
            "/servers/{id}/reset-host-key",
            post(servers::reset_host_key),
        )
        .route("/servers/{id}/delete", post(servers::delete))
        .route("/servers/{id}/reboot", post(servers::reboot))
        .route("/servers/{id}/prepare", post(servers::prepare))
        .route(
            "/servers/{id}/command",
            get(servers::command_form).post(servers::command),
        )
        .route(
            "/servers/{id}/packages",
            get(packages::show).post(packages::act),
        )
        .route("/servers/{id}/firewall", get(firewall::show))
        .route("/servers/{id}/firewall/install", post(firewall::install))
        .route("/servers/{id}/firewall/enable", post(firewall::enable))
        .route("/servers/{id}/firewall/disable", post(firewall::disable))
        .route("/servers/{id}/firewall/add", post(firewall::add))
        .route("/servers/{id}/firewall/delete", post(firewall::delete))
        .route(
            "/servers/{id}/services",
            get(services::show).post(services::act),
        )
        .route(
            "/servers/{id}/networks",
            get(networks::list).post(networks::create),
        )
        .route(
            "/servers/{id}/networks/create-again",
            post(networks::create_again),
        )
        .route("/servers/{id}/networks/refresh", post(networks::refresh))
        .route("/servers/{id}/networks/import", post(networks::import))
        .route("/servers/{id}/networks/delete", post(networks::delete))
        .route(
            "/applications/{id}/networks",
            post(networks::save_application),
        )
        .route(
            "/databases/{kind}/{id}/networks",
            post(networks::save_database),
        )
        .route(
            "/applications/{id}/swarm",
            get(swarm_settings::application).post(swarm_settings::save_application),
        )
        .route(
            "/databases/{kind}/{id}/swarm",
            get(swarm_settings::database).post(swarm_settings::save_database),
        )
        .route("/compose/{id}/networks", post(compose::save_networks))
        .route("/compose/{id}/isolation", post(compose::save_isolation))
        .route("/servers/{id}/docker", get(docker::show))
        .route("/servers/{id}/docker/container", post(docker::container))
        .route("/servers/{id}/docker/events", get(docker::events))
        .route("/servers/{id}/docker/logs", get(docker::logs))
        .route("/servers/{id}/docker/details", get(docker::details))
        .route("/servers/{id}/docker/nightly", post(docker::set_nightly))
        .route("/servers/{id}/docker/pull", post(docker::pull))
        .route("/servers/{id}/docker/build", post(docker::build))
        .route(
            "/servers/{id}/docker/remove-image",
            post(docker::remove_image),
        )
        .route(
            "/servers/{id}/docker/remove-volume",
            post(docker::remove_volume),
        )
        .route("/servers/{id}/docker/prune", post(docker::prune))
        .route("/servers/{id}/docker/clean", post(docker::clean))
        .route("/xterm-6.0.0/{file}", get(terminal::asset))
        .route("/terminal.js", get(terminal::script))
        .route("/servers/{id}/terminal", get(terminal::show))
        .route("/servers/{id}/terminal/unlock", post(terminal::unlock))
        .route("/servers/{id}/terminal/connect", get(terminal::connect))
        .route(
            "/servers/{id}/files",
            get(files::show)
                .post(files::save)
                .layer(DefaultBodyLimit::max(files::FORM_LIMIT)),
        )
        .route("/servers/{id}/files/act", post(files::act))
        .route("/servers/{id}/files/download", get(files::download))
        .route(
            "/servers/{id}/files/upload",
            post(files::upload).layer(DefaultBodyLimit::disable()),
        )
        .route("/projects", get(projects::list).post(projects::create))
        .route("/projects/{id}/delete", post(projects::delete))
        .route("/deploy", get(launch::form).post(launch::create))
        .route("/applications", get(apps::list).post(apps::create))
        .route("/applications/{id}", get(apps::show))
        .route("/applications/{id}/docker", post(apps::save_docker))
        .route("/applications/{id}/git", post(apps::save_git))
        .route("/applications/{id}/build", post(apps::save_build))
        .route("/applications/{id}/env", post(apps::save_env))
        .route(
            "/applications/{id}/resources",
            post(resources::save_application),
        )
        .route("/applications/{id}/ports", post(apps::add_port))
        .route("/applications/{id}/ports/delete", post(apps::delete_port))
        .route("/applications/{id}/mounts", post(mounts::application::add))
        .route(
            "/applications/{id}/mounts/delete",
            post(mounts::application::delete),
        )
        .route(
            "/applications/{id}/mounts/{mount}",
            get(mounts::application::show).post(mounts::application::change),
        )
        .route("/databases/{kind}/{id}/mounts", post(mounts::database::add))
        .route(
            "/databases/{kind}/{id}/mounts/delete",
            post(mounts::database::delete),
        )
        .route(
            "/databases/{kind}/{id}/mounts/{mount}",
            get(mounts::database::show).post(mounts::database::change),
        )
        .route("/applications/{id}/deploy", post(apps::deploy))
        .route("/git-accounts", get(git::list))
        .route("/git-accounts/new/{kind}", get(git::new).post(git::create))
        .route("/git-accounts/{id}", get(git::edit).post(git::save))
        .route("/git-accounts/{id}/connect", get(git::connect))
        .route("/git-accounts/{id}/find", post(git::find_installation))
        .route("/git-accounts/{id}/repositories", get(git::repositories))
        .route("/git-accounts/{id}/share", post(git::share))
        .route("/git-accounts/{id}/delete", post(git::delete))
        .route("/api/providers/github/setup", get(git::github_setup))
        .route("/api/providers/{kind}/callback", get(git::oauth_callback))
        .route(
            "/applications/{id}/repository",
            get(git::application_page).post(git::choose_application),
        )
        .route(
            "/applications/{id}/upload",
            post(uploads::upload).layer(DefaultBodyLimit::disable()),
        )
        .route("/applications/{id}/source", post(git::switch_application))
        .route(
            "/compose/{id}/repository",
            get(git::compose_page).post(git::choose_compose),
        )
        .route("/compose/{id}/source", post(git::switch_compose))
        .route("/applications/{id}/auto", post(webhook::save_application))
        .route(
            "/applications/{id}/auto/new-address",
            post(webhook::renew_application),
        )
        .route("/compose/{id}/auto", post(webhook::save_compose))
        .route(
            "/compose/{id}/auto/new-address",
            post(webhook::renew_compose),
        )
        .route(
            "/api/deploy/github",
            post(webhook::github_app).layer(DefaultBodyLimit::max(webhook::BODY_LIMIT)),
        )
        .route(
            "/api/deploy/{token}",
            post(webhook::application).layer(DefaultBodyLimit::max(webhook::BODY_LIMIT)),
        )
        .route(
            "/api/deploy/compose/{token}",
            post(webhook::compose_service).layer(DefaultBodyLimit::max(webhook::BODY_LIMIT)),
        )
        .route(
            "/applications/{id}/history/delete",
            post(apps::clear_history),
        )
        .route("/compose/{id}/history/delete", post(compose::clear_history))
        .route("/applications/{id}/rollback", post(apps::rollback))
        .route("/applications/{id}/start", post(apps::start_service))
        .route("/applications/{id}/stop", post(apps::stop_service))
        .route("/applications/{id}/restart", post(apps::restart))
        .route(
            "/applications/{id}/domains/{domain}/check",
            get(domains::check),
        )
        .route("/applications/{id}/delete", post(apps::delete))
        .route("/applications/{id}/logs", get(apps::logs))
        .route("/projects/{id}", get(projects::show))
        .route(
            "/applications/{id}/rename",
            post(copies::rename_application),
        )
        .route("/applications/{id}/copy", post(copies::copy_application))
        .route("/applications/{id}/move", post(transfer::move_application))
        .route("/compose/{id}/move", post(transfer::move_compose))
        .route("/databases/{kind}/{id}/move", post(transfer::move_database))
        .route("/overview", get(overview::show))
        .route("/search", get(search::show))
        .route("/tags", get(tags::list).post(tags::create))
        .route("/tags/{id}", post(tags::update))
        .route("/tags/{id}/delete", post(tags::delete))
        .route("/projects/{id}/tags", post(tags::choose))
        .route("/projects/{id}/services", post(bulk::apply))
        .route("/compose/{id}/rename", post(copies::rename_compose))
        .route("/compose/{id}/copy", post(copies::copy_compose))
        .route(
            "/databases/{kind}/{id}/rename",
            post(copies::rename_database),
        )
        .route("/databases/{kind}/{id}/copy", post(copies::copy_database))
        .route("/projects/{id}/rename", post(copies::rename_project))
        .route("/projects/{id}/copy", post(copies::copy_project))
        .route(
            "/projects/{id}/environments/rename",
            post(copies::rename_environment),
        )
        .route(
            "/projects/{id}/environments/copy",
            post(copies::copy_environment),
        )
        .route("/projects/{id}/env", post(projects::save_env))
        .route(
            "/projects/{id}/environments",
            post(projects::create_environment),
        )
        .route(
            "/projects/{id}/environments/delete",
            post(projects::delete_environment),
        )
        .route(
            "/applications/{id}/domains",
            get(domains::show).post(domains::create),
        )
        .route("/applications/{id}/domains/{domain}", post(domains::update))
        .route(
            "/applications/{id}/domains/{domain}/toggle",
            post(domains::toggle),
        )
        .route(
            "/applications/{id}/domains/{domain}/delete",
            post(domains::delete),
        )
        .route("/applications/{id}/link", post(tunnel::open_link))
        .route("/applications/{id}/link/delete", post(tunnel::close_link))
        .route("/applications/{id}/users", post(domains::add_user))
        .route(
            "/applications/{id}/users/delete",
            post(domains::delete_user),
        )
        .route("/applications/{id}/redirects", post(domains::add_redirect))
        .route(
            "/applications/{id}/redirects/delete",
            post(domains::delete_redirect),
        )
        .route(
            "/registries",
            get(registries::list).post(registries::create),
        )
        .route("/ai", get(ai::list).post(ai::create))
        .route("/ai/allowed", post(ai::save_allowed))
        .route("/ai/explain", post(ai::explain))
        .route("/ai/suggest", get(ai::suggest_form).post(ai::suggest))
        .route(
            "/ai/suggestions/{id}",
            get(ai::suggestions).post(ai::use_suggestion),
        )
        .route("/ai/{id}", post(ai::update))
        .route("/ai/{id}/delete", post(ai::delete))
        .route("/ai/{id}/models", get(ai::models).post(ai::save_model))
        .route("/ai/{id}/test", post(ai::test))
        .route("/telemetry", get(telemetry::list).post(telemetry::create))
        .route("/servers/{id}/builds", post(servers::set_builds))
        .route(
            "/telemetry/servers/{id}",
            get(telemetry::server).post(telemetry::save_server),
        )
        .route("/telemetry/{id}", post(telemetry::update))
        .route("/telemetry/{id}/delete", post(telemetry::delete))
        .route("/telemetry/{id}/test", post(telemetry::test))
        .route("/dns", get(dns::list_providers).post(dns::create))
        .route("/dns/{id}", get(dns::zones).post(dns::update))
        .route("/dns/{id}/delete", post(dns::delete))
        .route("/dns/{id}/zone", get(dns::zone))
        .route("/dns/{id}/records", post(dns::save_record))
        .route("/dns/{id}/records/delete", post(dns::delete_record))
        .route("/vaults", get(vaults::list).post(vaults::create))
        .route("/vaults/{id}", post(vaults::update))
        .route("/vaults/{id}/test", post(vaults::test))
        .route("/vaults/{id}/names", get(vaults::names))
        .route("/vaults/{id}/delete", post(vaults::delete))
        .route("/registries/{id}", post(registries::update))
        .route("/registries/{id}/delete", post(registries::delete))
        .route("/registries/{id}/login", post(registries::login))
        .route(
            "/applications/{id}/previews",
            get(previews::show).post(previews::save),
        )
        .route(
            "/applications/{id}/previews/{preview}/deploy",
            post(previews::deploy),
        )
        .route(
            "/applications/{id}/previews/{preview}/delete",
            post(previews::delete),
        )
        .route("/applications/{id}/images", post(apps::save_images))
        .route(
            "/applications/{id}/patches",
            get(patches::application::show).post(patches::application::save),
        )
        .route(
            "/applications/{id}/patches/toggle",
            post(patches::application::toggle),
        )
        .route(
            "/applications/{id}/patches/delete",
            post(patches::application::delete),
        )
        .route(
            "/compose/{id}/patches",
            get(patches::compose::show).post(patches::compose::save),
        )
        .route(
            "/compose/{id}/patches/toggle",
            post(patches::compose::toggle),
        )
        .route(
            "/compose/{id}/patches/delete",
            post(patches::compose::delete),
        )
        .route("/certificates", get(certs::list).post(certs::create))
        .route("/certificates/{id}", post(certs::replace))
        .route("/certificates/{id}/delete", post(certs::delete))
        .route("/servers/{id}/web", get(traefik::show))
        .route("/servers/{id}/web/install", post(traefik::install))
        .route("/servers/{id}/web/restart", post(traefik::restart))
        .route("/servers/{id}/web/tunnel", post(tunnel::open_server))
        .route(
            "/servers/{id}/web/tunnel/delete",
            post(tunnel::close_server),
        )
        .route(
            "/servers/{id}/web/files",
            get(web_files::files).post(web_files::save),
        )
        .route("/servers/{id}/security", get(checks::show))
        .route("/servers/{id}/security/protect", post(checks::protect))
        .route("/servers/{id}/security/keys-only", post(checks::keys_only))
        .route("/servers/{id}/health", get(health::show))
        .route("/servers/{id}/gpu", post(checks::set_up_gpu))
        .route(
            "/servers/{id}/web/requests",
            get(requests::show).post(requests::switch),
        )
        .route("/request-cleanup", post(requests::set_cleanup))
        .route("/services-here", post(servers::set_services_here))
        .route("/servers/{id}/web/files/delete", post(web_files::delete))
        .route("/servers/{id}/web/setup", post(web_files::save_setup))
        .route(
            "/servers/{id}/web/dashboard",
            post(web_files::save_dashboard),
        )
        .route("/servers/{id}/web/logs", get(traefik::logs))
        .route("/panel-address", post(traefik::set_panel_address))
        .route("/panel-address/detect", post(traefik::detect_panel_address))
        .route("/panel-domain", post(traefik::set_panel_domain))
        .route("/panel-close", post(traefik::close_panel))
        .route("/compose", get(compose::list).post(compose::create))
        .route("/compose/{id}", get(compose::show))
        .route("/compose/{id}/raw", post(compose::save_raw))
        .route("/compose/{id}/git", post(compose::save_git))
        .route("/compose/{id}/options", post(compose::save_options))
        .route("/compose/{id}/env", post(compose::save_env))
        .route("/compose/{id}/deploy", post(compose::deploy))
        .route("/compose/{id}/start", post(compose::start))
        .route("/compose/{id}/stop", post(compose::stop))
        .route("/compose/{id}/restart", post(compose::restart))
        .route(
            "/compose/{id}/domains/{domain}/check",
            get(compose::check_domain),
        )
        .route("/compose/{id}/delete", post(compose::delete))
        .route("/compose/{id}/domains", post(compose::add_domain))
        .route(
            "/compose/{id}/domains/{domain}",
            post(compose::update_domain),
        )
        .route(
            "/compose/{id}/domains/{domain}/toggle",
            post(compose::toggle_domain),
        )
        .route(
            "/compose/{id}/domains/{domain}/delete",
            post(compose::delete_domain),
        )
        .route("/compose/{id}/files", post(mounts::composed::add))
        .route("/compose/{id}/files/delete", post(mounts::composed::delete))
        .route(
            "/compose/{id}/files/{mount}",
            get(mounts::composed::show).post(mounts::composed::change),
        )
        .route("/compose/{id}/logs", get(compose::logs))
        .route("/compose/{id}/result", get(compose::show_result))
        .route("/compose/{id}/import", post(templates::replace))
        .route("/templates", get(templates::list))
        .route(
            "/templates/import",
            get(templates::import_form).post(templates::import),
        )
        .route("/templates/{id}/bookmark", post(templates::bookmark))
        .route(
            "/templates/{id}",
            get(templates::show).post(templates::create),
        )
        .route(
            "/opendeploy-backup",
            get(self_backup::page).post(self_backup::create),
        )
        .route("/opendeploy-update", get(update::page).post(update::start))
        .route("/opendeploy-backup/restore", post(self_backup::restore))
        .route("/opendeploy-backup/{id}", post(self_backup::update))
        .route("/opendeploy-backup/{id}/run", post(self_backup::run_now))
        .route("/opendeploy-backup/{id}/delete", post(self_backup::delete))
        .route("/servers/{id}/nodes", get(nodes::show).post(nodes::act))
        .route("/servers/{id}/nodes/join", get(nodes::join))
        .route("/backups", get(backups::list).post(backups::create))
        .route("/backups/{id}", get(backups::show).post(backups::update))
        .route("/backups/{id}/run", post(backups::run_now))
        .route("/backups/{id}/delete", post(backups::delete))
        .route(
            "/backups/{id}/restore",
            get(backups::files).post(backups::restore),
        )
        .route("/backups/{id}/download", post(backups::download_link))
        .route(
            "/volume-backups/{id}/download",
            post(volumes::download_link),
        )
        .route("/volume-backups", post(volumes::create))
        .route(
            "/volume-backups/{id}",
            get(volumes::show).post(volumes::update),
        )
        .route("/volume-backups/{id}/run", post(volumes::run_now))
        .route("/volume-backups/{id}/delete", post(volumes::delete))
        .route(
            "/volume-backups/{id}/restore",
            get(volumes::files).post(volumes::restore),
        )
        .route("/storage", get(storage::list).post(storage::create))
        .route("/storage/{id}", post(storage::update))
        .route("/storage/{id}/test", post(storage::test))
        .route("/storage/{id}/delete", post(storage::delete))
        .route("/schedules", get(schedules::list).post(schedules::create))
        .route(
            "/schedules/{id}",
            get(schedules::show).post(schedules::update),
        )
        .route("/schedules/{id}/run", post(schedules::run_now))
        .route("/schedules/{id}/delete", post(schedules::delete))
        .route("/databases", get(databases::list).post(databases::create))
        .route("/databases/{kind}/{id}", get(databases::show))
        .route("/databases/{kind}/{id}/deploy", post(databases::deploy))
        .route("/databases/{kind}/{id}/stop", post(databases::stop))
        .route("/databases/{kind}/{id}/restart", post(databases::restart))
        .route("/databases/{kind}/{id}/port", post(databases::set_port))
        .route(
            "/databases/{kind}/{id}/password",
            post(databases::set_password),
        )
        .route("/databases/{kind}/{id}/rebuild", post(databases::rebuild))
        .route("/databases/{kind}/{id}/env", post(databases::set_env))
        .route(
            "/databases/{kind}/{id}/resources",
            post(resources::save_database),
        )
        .route("/databases/{kind}/{id}/logs", get(databases::logs))
        .route("/databases/{kind}/{id}/delete", post(databases::delete))
        .route("/jobs", get(jobs::list))
        .route("/jobs/{id}", get(jobs::show))
        .route("/jobs/{id}/log", get(jobs::log))
        .route("/jobs/{id}/stop", post(jobs::stop))
        .layer(middleware::from_fn(auth::guard))
        .with_state(app)
}
