

CREATE TYPE public."DnsProviderType" AS ENUM (
    'cloudflare',
    'route53',
    'porkbun',
    'infomaniak',
    'ovh'
);

CREATE TYPE public."RegistryType" AS ENUM (
    'selfHosted',
    'cloud'
);

CREATE TYPE public."TelemetryProviderType" AS ENUM (
    'loki',
    'datadog',
    'betterstack',
    'elasticsearch',
    'splunk_hec',
    'aws_cloudwatch',
    'prometheus_remote_write',
    'new_relic',
    'influxdb'
);

CREATE TYPE public."VaultProviderType" AS ENUM (
    'hashicorp',
    'infisical',
    'aws',
    'aws-parameter-store',
    'doppler',
    'azure',
    'scaleway',
    'phase'
);

CREATE TYPE public."applicationStatus" AS ENUM (
    'idle',
    'running',
    'done',
    'error'
);

CREATE TYPE public."backupType" AS ENUM (
    'database',
    'compose'
);

CREATE TYPE public."buildType" AS ENUM (
    'dockerfile',
    'heroku_buildpacks',
    'paketo_buildpacks',
    'nixpacks',
    'static',
    'railpack'
);

CREATE TYPE public."certificateType" AS ENUM (
    'letsencrypt',
    'none',
    'custom'
);

CREATE TYPE public."cloudServerStatus" AS ENUM (
    'provisioning',
    'configuring',
    'ready',
    'upgrading',
    'error',
    'suspended',
    'terminating'
);

CREATE TYPE public."composeType" AS ENUM (
    'docker-compose',
    'stack'
);

CREATE TYPE public."databaseType" AS ENUM (
    'postgres',
    'mariadb',
    'mysql',
    'mongo',
    'web-server',
    'libsql'
);

CREATE TYPE public."deploymentStatus" AS ENUM (
    'running',
    'done',
    'error',
    'cancelled'
);

CREATE TYPE public."domainType" AS ENUM (
    'compose',
    'application',
    'preview'
);

CREATE TYPE public."gitProviderType" AS ENUM (
    'github',
    'gitlab',
    'bitbucket',
    'gitea'
);

CREATE TYPE public."mountType" AS ENUM (
    'bind',
    'volume',
    'file'
);

CREATE TYPE public."networkDriver" AS ENUM (
    'bridge',
    'overlay'
);

CREATE TYPE public."notificationType" AS ENUM (
    'slack',
    'telegram',
    'discord',
    'email',
    'resend',
    'gotify',
    'ntfy',
    'mattermost',
    'pushover',
    'custom',
    'lark',
    'teams'
);

CREATE TYPE public."patchType" AS ENUM (
    'create',
    'update',
    'delete'
);

CREATE TYPE public."protocolType" AS ENUM (
    'tcp',
    'udp'
);

CREATE TYPE public."publishModeType" AS ENUM (
    'ingress',
    'host'
);

CREATE TYPE public."sandboxNetworkMode" AS ENUM (
    'isolated',
    'internet'
);

CREATE TYPE public."sandboxStatus" AS ENUM (
    'creating',
    'running',
    'killed',
    'error'
);

CREATE TYPE public."scheduleType" AS ENUM (
    'application',
    'compose',
    'server',
    'dokploy-server'
);

CREATE TYPE public."serverStatus" AS ENUM (
    'active',
    'inactive'
);

CREATE TYPE public."serverType" AS ENUM (
    'deploy',
    'build'
);

CREATE TYPE public."serviceType" AS ENUM (
    'application',
    'postgres',
    'mysql',
    'mariadb',
    'mongo',
    'redis',
    'compose',
    'libsql'
);

CREATE TYPE public."shellType" AS ENUM (
    'bash',
    'sh'
);

CREATE TYPE public."sourceType" AS ENUM (
    'docker',
    'git',
    'github',
    'gitea',
    'drop',
    'gitlab',
    'bitbucket'
);

CREATE TYPE public."sourceTypeCompose" AS ENUM (
    'git',
    'github',
    'gitea',
    'raw',
    'gitlab',
    'bitbucket'
);

CREATE TYPE public."sqldNode" AS ENUM (
    'primary',
    'replica'
);

CREATE TYPE public."triggerType" AS ENUM (
    'push',
    'tag'
);

CREATE TABLE public.account (
    id text NOT NULL,
    account_id text NOT NULL,
    provider_id text NOT NULL,
    user_id text NOT NULL,
    access_token text,
    refresh_token text,
    id_token text,
    access_token_expires_at timestamp without time zone,
    refresh_token_expires_at timestamp without time zone,
    scope text,
    password text,
    "is2FAEnabled" boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL,
    "resetPasswordToken" text,
    "resetPasswordExpiresAt" text,
    "confirmationToken" text,
    "confirmationExpiresAt" text
);

CREATE TABLE public.ai (
    "aiId" text NOT NULL,
    name text NOT NULL,
    "apiUrl" text NOT NULL,
    "apiKey" text NOT NULL,
    model text NOT NULL,
    "isEnabled" boolean DEFAULT true NOT NULL,
    "organizationId" text NOT NULL,
    "createdAt" text NOT NULL
);

CREATE TABLE public.apikey (
    id text NOT NULL,
    name text,
    start text,
    prefix text,
    key text NOT NULL,
    refill_interval integer,
    refill_amount integer,
    last_refill_at timestamp without time zone,
    enabled boolean,
    rate_limit_enabled boolean,
    rate_limit_time_window integer,
    rate_limit_max integer,
    request_count integer,
    remaining integer,
    last_request timestamp without time zone,
    expires_at timestamp without time zone,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL,
    permissions text,
    metadata text,
    config_id text DEFAULT 'default'::text NOT NULL,
    reference_id text NOT NULL
);

CREATE TABLE public.application (
    "applicationId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    description text,
    env text,
    "memoryReservation" text,
    "memoryLimit" text,
    "cpuReservation" text,
    "cpuLimit" text,
    title text,
    enabled boolean,
    subtitle text,
    command text,
    "refreshToken" text,
    "sourceType" public."sourceType" DEFAULT 'github'::public."sourceType" NOT NULL,
    repository text,
    owner text,
    branch text,
    "buildPath" text DEFAULT '/'::text,
    "autoDeploy" boolean,
    username text,
    password text,
    "dockerImage" text,
    "customGitUrl" text,
    "customGitBranch" text,
    "customGitBuildPath" text,
    dockerfile text DEFAULT 'Dockerfile'::text,
    "applicationStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "buildType" public."buildType" DEFAULT 'nixpacks'::public."buildType" NOT NULL,
    "createdAt" text NOT NULL,
    "registryId" text,
    replicas integer DEFAULT 1 NOT NULL,
    "healthCheckSwarm" json,
    "restartPolicySwarm" json,
    "placementSwarm" json,
    "updateConfigSwarm" json,
    "rollbackConfigSwarm" json,
    "modeSwarm" json,
    "labelsSwarm" json,
    "networkSwarm" json,
    "dropBuildPath" text,
    "buildArgs" text,
    "customGitSSHKeyId" text,
    "publishDirectory" text,
    "dockerContextPath" text,
    "gitlabProjectId" integer,
    "gitlabRepository" text,
    "gitlabOwner" text,
    "gitlabBranch" text,
    "gitlabBuildPath" text DEFAULT '/'::text,
    "gitlabPathNamespace" text,
    "bitbucketRepository" text,
    "bitbucketOwner" text,
    "bitbucketBranch" text,
    "bitbucketBuildPath" text DEFAULT '/'::text,
    "githubId" text,
    "gitlabId" text,
    "bitbucketId" text,
    "dockerBuildStage" text,
    "serverId" text,
    "registryUrl" text,
    "herokuVersion" text DEFAULT '24'::text,
    "previewEnv" text,
    "previewBuildArgs" text,
    "previewWildcard" text,
    "previewPort" integer DEFAULT 3000,
    "previewHttps" boolean DEFAULT false NOT NULL,
    "previewPath" text DEFAULT '/'::text,
    "certificateType" public."certificateType" DEFAULT 'none'::public."certificateType" NOT NULL,
    "previewLimit" integer DEFAULT 3,
    "isPreviewDeploymentsActive" boolean DEFAULT false,
    "previewCustomCertResolver" text,
    "watchPaths" text[],
    "cleanCache" boolean DEFAULT false,
    "giteaRepository" text,
    "giteaOwner" text,
    "giteaBranch" text,
    "giteaBuildPath" text DEFAULT '/'::text,
    "giteaId" text,
    "enableSubmodules" boolean DEFAULT false NOT NULL,
    "triggerType" public."triggerType" DEFAULT 'push'::public."triggerType",
    "isStaticSpa" boolean,
    "rollbackActive" boolean DEFAULT false,
    "previewRequireCollaboratorPermissions" boolean DEFAULT true,
    "railpackVersion" text DEFAULT '0.15.4'::text,
    "previewLabels" text[],
    "environmentId" text NOT NULL,
    "stopGracePeriodSwarm" bigint,
    "previewBuildSecrets" text,
    "buildSecrets" text,
    "endpointSpecSwarm" json,
    "buildServerId" text,
    "buildRegistryId" text,
    args text[],
    "rollbackRegistryId" text,
    "createEnvFile" boolean DEFAULT true NOT NULL,
    "bitbucketRepositorySlug" text,
    "ulimitsSwarm" json,
    icon text,
    "networkIds" text[] DEFAULT '{}'::text[],
    "detachDokployNetwork" boolean DEFAULT false NOT NULL,
    "previewForwardAuthEnabled" boolean DEFAULT false NOT NULL,
    "ssoAllowedEmails" text[],
    "ssoAllowedGroups" text[],
    "ssoAllowedEmailDomains" text[],
    "shmSize" text,
    "logDriverSwarm" json,
    "assignedTo" text
);

CREATE TABLE public.audit_log (
    id text NOT NULL,
    organization_id text,
    user_id text,
    user_email text NOT NULL,
    user_role text NOT NULL,
    action text NOT NULL,
    resource_type text NOT NULL,
    resource_id text,
    resource_name text,
    metadata text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.backup (
    "backupId" text NOT NULL,
    schedule text NOT NULL,
    enabled boolean,
    database text NOT NULL,
    prefix text NOT NULL,
    "destinationId" text NOT NULL,
    "databaseType" public."databaseType" NOT NULL,
    "postgresId" text,
    "mariadbId" text,
    "mysqlId" text,
    "mongoId" text,
    "keepLatestCount" integer,
    "userId" text,
    "appName" text NOT NULL,
    "serviceName" text,
    "backupType" public."backupType" DEFAULT 'database'::public."backupType" NOT NULL,
    "composeId" text,
    metadata jsonb,
    "libsqlId" text,
    "includeEncryptionKey" boolean DEFAULT true NOT NULL,
    "customName" text
);

CREATE TABLE public.bitbucket (
    "bitbucketId" text NOT NULL,
    "bitbucketUsername" text,
    "appPassword" text,
    "bitbucketWorkspaceName" text,
    "gitProviderId" text NOT NULL,
    "apiToken" text,
    "bitbucketEmail" text
);

CREATE TABLE public.certificate (
    "certificateId" text NOT NULL,
    name text NOT NULL,
    "certificateData" text NOT NULL,
    "privateKey" text NOT NULL,
    "certificatePath" text NOT NULL,
    "autoRenew" boolean,
    "serverId" text,
    "organizationId" text NOT NULL
);

CREATE TABLE public.cloud_server (
    "cloudServerId" text NOT NULL,
    "organizationId" text NOT NULL,
    "serverId" text,
    plan text NOT NULL,
    status public."cloudServerStatus" NOT NULL,
    "providerVmId" text,
    "providerVpcId" text,
    "providerFirewallId" text,
    zone text NOT NULL,
    "sshKeyId" text,
    "ipAddress" text,
    hostname text,
    "stripeSubscriptionId" text,
    "stripeCheckoutSessionId" text,
    "suspendedAt" text,
    "paymentReminderAt" text,
    "bandwidthBytes" bigint DEFAULT 0 NOT NULL,
    "bandwidthMeasuredAt" text,
    "errorMessage" text,
    "createdAt" text NOT NULL,
    "updatedAt" text NOT NULL
);

CREATE TABLE public.compose (
    "composeId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    description text,
    env text,
    "composeFile" text DEFAULT ''::text NOT NULL,
    "refreshToken" text,
    "sourceType" public."sourceTypeCompose" DEFAULT 'github'::public."sourceTypeCompose" NOT NULL,
    "composeType" public."composeType" DEFAULT 'docker-compose'::public."composeType" NOT NULL,
    repository text,
    owner text,
    branch text,
    "autoDeploy" boolean,
    "customGitUrl" text,
    "customGitBranch" text,
    command text DEFAULT ''::text NOT NULL,
    "composePath" text DEFAULT './docker-compose.yml'::text NOT NULL,
    "composeStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "createdAt" text NOT NULL,
    "customGitSSHKeyId" text,
    "gitlabProjectId" integer,
    "gitlabRepository" text,
    "gitlabOwner" text,
    "gitlabBranch" text,
    "gitlabPathNamespace" text,
    "bitbucketRepository" text,
    "bitbucketOwner" text,
    "bitbucketBranch" text,
    "githubId" text,
    "gitlabId" text,
    "bitbucketId" text,
    suffix text DEFAULT ''::text NOT NULL,
    randomize boolean DEFAULT false NOT NULL,
    "serverId" text,
    "isolatedDeployment" boolean DEFAULT false NOT NULL,
    "watchPaths" text[],
    "giteaRepository" text,
    "giteaOwner" text,
    "giteaBranch" text,
    "giteaId" text,
    "enableSubmodules" boolean DEFAULT false NOT NULL,
    "triggerType" public."triggerType" DEFAULT 'push'::public."triggerType",
    "isolatedDeploymentsVolume" boolean DEFAULT false NOT NULL,
    "environmentId" text NOT NULL,
    "bitbucketRepositorySlug" text,
    "serviceNetworks" jsonb DEFAULT '[]'::jsonb,
    icon text,
    "createEnvFile" boolean DEFAULT true NOT NULL,
    "pullImages" boolean DEFAULT false NOT NULL,
    "assignedTo" text
);

CREATE TABLE public.custom (
    "customId" text NOT NULL,
    endpoint text NOT NULL,
    headers jsonb
);

CREATE TABLE public.deployment (
    "deploymentId" text NOT NULL,
    title text NOT NULL,
    status public."deploymentStatus" DEFAULT 'running'::public."deploymentStatus",
    "logPath" text NOT NULL,
    "applicationId" text,
    "createdAt" text NOT NULL,
    "composeId" text,
    description text,
    "serverId" text,
    "isPreviewDeployment" boolean DEFAULT false,
    "previewDeploymentId" text,
    "errorMessage" text,
    "startedAt" text,
    "finishedAt" text,
    "scheduleId" text,
    "backupId" text,
    "rollbackId" text,
    pid text,
    "volumeBackupId" text,
    "buildServerId" text
);

CREATE TABLE public.destination (
    "destinationId" text NOT NULL,
    name text NOT NULL,
    "accessKey" text NOT NULL,
    "secretAccessKey" text NOT NULL,
    bucket text NOT NULL,
    region text NOT NULL,
    endpoint text NOT NULL,
    provider text,
    "organizationId" text NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "additionalFlags" text[],
    "encryptionEnabled" boolean DEFAULT false NOT NULL,
    "encryptionKey" text
);

CREATE TABLE public.discord (
    "discordId" text NOT NULL,
    "webhookUrl" text NOT NULL,
    decoration boolean
);

CREATE TABLE public.dns_provider (
    "dnsProviderId" text NOT NULL,
    name text NOT NULL,
    "providerType" public."DnsProviderType" NOT NULL,
    config jsonb NOT NULL,
    "organizationId" text NOT NULL,
    "createdAt" text NOT NULL
);

CREATE TABLE public.domain (
    "domainId" text NOT NULL,
    host text NOT NULL,
    https boolean DEFAULT false NOT NULL,
    port integer DEFAULT 3000,
    path text DEFAULT '/'::text,
    "uniqueConfigKey" integer NOT NULL,
    "createdAt" text NOT NULL,
    "applicationId" text,
    "certificateType" public."certificateType" DEFAULT 'none'::public."certificateType" NOT NULL,
    "serviceName" text,
    "domainType" public."domainType" DEFAULT 'application'::public."domainType",
    "composeId" text,
    "previewDeploymentId" text,
    "customCertResolver" text,
    "internalPath" text DEFAULT '/'::text,
    "stripPath" boolean DEFAULT false NOT NULL,
    "customEntrypoint" text,
    middlewares text[] DEFAULT ARRAY[]::text[],
    "forwardAuthEnabled" boolean DEFAULT false NOT NULL,
    enabled boolean DEFAULT true NOT NULL
);

CREATE SEQUENCE public."domain_uniqueConfigKey_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public."domain_uniqueConfigKey_seq" OWNED BY public.domain."uniqueConfigKey";

CREATE TABLE public.email (
    "emailId" text NOT NULL,
    "smtpServer" text NOT NULL,
    "smtpPort" integer NOT NULL,
    username text NOT NULL,
    password text NOT NULL,
    "fromAddress" text NOT NULL,
    "toAddress" text[] NOT NULL
);

CREATE TABLE public.environment (
    "environmentId" text NOT NULL,
    name text NOT NULL,
    description text,
    "createdAt" text NOT NULL,
    "projectId" text NOT NULL,
    env text DEFAULT ''::text NOT NULL,
    "isDefault" boolean DEFAULT false NOT NULL,
    "assignedTo" text
);

CREATE TABLE public.forward_auth_settings (
    "forwardAuthSettingsId" text NOT NULL,
    "authDomain" text NOT NULL,
    "baseDomain" text NOT NULL,
    https boolean DEFAULT true NOT NULL,
    "certificateType" public."certificateType" DEFAULT 'letsencrypt'::public."certificateType" NOT NULL,
    "customCertResolver" text,
    "providerId" text,
    "serverId" text,
    "createdAt" text NOT NULL
);

CREATE TABLE public.git_provider (
    "gitProviderId" text NOT NULL,
    name text NOT NULL,
    "providerType" public."gitProviderType" DEFAULT 'github'::public."gitProviderType" NOT NULL,
    "createdAt" text NOT NULL,
    "organizationId" text NOT NULL,
    "userId" text NOT NULL,
    "sharedWithOrganization" boolean DEFAULT false NOT NULL
);

CREATE TABLE public.gitea (
    "giteaId" text NOT NULL,
    "giteaUrl" text DEFAULT 'https://gitea.com'::text NOT NULL,
    redirect_uri text,
    client_id text,
    client_secret text,
    "gitProviderId" text NOT NULL,
    access_token text,
    refresh_token text,
    expires_at integer,
    scopes text DEFAULT 'repo,repo:status,read:user,read:org'::text,
    last_authenticated_at integer,
    "giteaInternalUrl" text
);

CREATE TABLE public.github (
    "githubId" text NOT NULL,
    "githubAppName" text,
    "githubAppId" integer,
    "githubClientId" text,
    "githubClientSecret" text,
    "githubInstallationId" text,
    "githubPrivateKey" text,
    "githubWebhookSecret" text,
    "gitProviderId" text NOT NULL,
    "githubUrl" text DEFAULT 'https://github.com'::text NOT NULL
);

CREATE TABLE public.gitlab (
    "gitlabId" text NOT NULL,
    application_id text,
    redirect_uri text,
    secret text,
    access_token text,
    refresh_token text,
    group_name text,
    expires_at integer,
    "gitProviderId" text NOT NULL,
    "gitlabUrl" text DEFAULT 'https://gitlab.com'::text NOT NULL,
    "gitlabInternalUrl" text
);

CREATE TABLE public.gotify (
    "gotifyId" text NOT NULL,
    "serverUrl" text NOT NULL,
    "appToken" text NOT NULL,
    priority integer DEFAULT 5 NOT NULL,
    decoration boolean
);

CREATE TABLE public.invitation (
    id text NOT NULL,
    organization_id text NOT NULL,
    email text NOT NULL,
    role text,
    status text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    inviter_id text NOT NULL,
    team_id text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.lark (
    "larkId" text NOT NULL,
    "webhookUrl" text NOT NULL
);

CREATE TABLE public.libsql (
    "libsqlId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    description text,
    "databaseUser" text NOT NULL,
    "databasePassword" text NOT NULL,
    "sqldNode" public."sqldNode" DEFAULT 'primary'::public."sqldNode" NOT NULL,
    "sqldPrimaryUrl" text,
    "enableNamespaces" boolean DEFAULT false NOT NULL,
    "dockerImage" text NOT NULL,
    command text,
    env text,
    "memoryReservation" text,
    "memoryLimit" text,
    "cpuReservation" text,
    "cpuLimit" text,
    "externalPort" integer,
    "externalGRPCPort" integer,
    "externalAdminPort" integer,
    "applicationStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "healthCheckSwarm" json,
    "restartPolicySwarm" json,
    "placementSwarm" json,
    "updateConfigSwarm" json,
    "rollbackConfigSwarm" json,
    "modeSwarm" json,
    "labelsSwarm" json,
    "networkSwarm" json,
    "stopGracePeriodSwarm" bigint,
    "endpointSpecSwarm" json,
    replicas integer DEFAULT 1 NOT NULL,
    "createdAt" text NOT NULL,
    "environmentId" text NOT NULL,
    "serverId" text,
    "networkIds" text[] DEFAULT '{}'::text[],
    "detachDokployNetwork" boolean DEFAULT false NOT NULL,
    "logDriverSwarm" json,
    "assignedTo" text
);

CREATE TABLE public.mariadb (
    "mariadbId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    description text,
    "databaseName" text NOT NULL,
    "databaseUser" text NOT NULL,
    "databasePassword" text NOT NULL,
    "rootPassword" text NOT NULL,
    "dockerImage" text NOT NULL,
    command text,
    env text,
    "memoryReservation" text,
    "memoryLimit" text,
    "cpuReservation" text,
    "cpuLimit" text,
    "externalPort" integer,
    "applicationStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "createdAt" text NOT NULL,
    "serverId" text,
    "healthCheckSwarm" json,
    "restartPolicySwarm" json,
    "placementSwarm" json,
    "updateConfigSwarm" json,
    "rollbackConfigSwarm" json,
    "modeSwarm" json,
    "labelsSwarm" json,
    "networkSwarm" json,
    replicas integer DEFAULT 1 NOT NULL,
    "environmentId" text NOT NULL,
    "stopGracePeriodSwarm" bigint,
    "endpointSpecSwarm" json,
    args text[],
    "ulimitsSwarm" json,
    "networkIds" text[] DEFAULT '{}'::text[],
    "detachDokployNetwork" boolean DEFAULT false NOT NULL,
    "shmSize" text,
    "logDriverSwarm" json,
    "assignedTo" text
);

CREATE TABLE public.mattermost (
    "mattermostId" text NOT NULL,
    "webhookUrl" text NOT NULL,
    channel text,
    username text
);

CREATE TABLE public.member (
    id text NOT NULL,
    organization_id text NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    created_at timestamp without time zone NOT NULL,
    "canCreateProjects" boolean DEFAULT false NOT NULL,
    "canAccessToSSHKeys" boolean DEFAULT false NOT NULL,
    "canCreateServices" boolean DEFAULT false NOT NULL,
    "canDeleteProjects" boolean DEFAULT false NOT NULL,
    "canDeleteServices" boolean DEFAULT false NOT NULL,
    "canAccessToDocker" boolean DEFAULT false NOT NULL,
    "canAccessToAPI" boolean DEFAULT false NOT NULL,
    "canAccessToGitProviders" boolean DEFAULT false NOT NULL,
    "canAccessToTraefikFiles" boolean DEFAULT false NOT NULL,
    "accesedProjects" text[] DEFAULT ARRAY[]::text[] NOT NULL,
    "accesedServices" text[] DEFAULT ARRAY[]::text[] NOT NULL,
    team_id text,
    "accessedEnvironments" text[] DEFAULT ARRAY[]::text[] NOT NULL,
    "canCreateEnvironments" boolean DEFAULT false NOT NULL,
    "canDeleteEnvironments" boolean DEFAULT false NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    "accessedGitProviders" text[] DEFAULT ARRAY[]::text[] NOT NULL,
    "accessedServers" text[] DEFAULT ARRAY[]::text[] NOT NULL
);

CREATE TABLE public.mongo (
    "mongoId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    description text,
    "databaseUser" text NOT NULL,
    "databasePassword" text NOT NULL,
    "dockerImage" text DEFAULT 'mongo:8'::text NOT NULL,
    command text,
    env text,
    "memoryReservation" text,
    "memoryLimit" text,
    "cpuReservation" text,
    "cpuLimit" text,
    "externalPort" integer,
    "applicationStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "createdAt" text NOT NULL,
    "serverId" text,
    "replicaSets" boolean DEFAULT false,
    "healthCheckSwarm" json,
    "restartPolicySwarm" json,
    "placementSwarm" json,
    "updateConfigSwarm" json,
    "rollbackConfigSwarm" json,
    "modeSwarm" json,
    "labelsSwarm" json,
    "networkSwarm" json,
    replicas integer DEFAULT 1 NOT NULL,
    "environmentId" text NOT NULL,
    "stopGracePeriodSwarm" bigint,
    "endpointSpecSwarm" json,
    args text[],
    "ulimitsSwarm" json,
    "networkIds" text[] DEFAULT '{}'::text[],
    "detachDokployNetwork" boolean DEFAULT false NOT NULL,
    "shmSize" text,
    "logDriverSwarm" json,
    "assignedTo" text
);

CREATE TABLE public.mount (
    "mountId" text NOT NULL,
    type public."mountType" NOT NULL,
    "hostPath" text,
    "volumeName" text,
    content text,
    "serviceType" public."serviceType" DEFAULT 'application'::public."serviceType" NOT NULL,
    "mountPath" text NOT NULL,
    "applicationId" text,
    "postgresId" text,
    "mariadbId" text,
    "mongoId" text,
    "mysqlId" text,
    "redisId" text,
    "composeId" text,
    "filePath" text,
    "libsqlId" text
);

CREATE TABLE public.mysql (
    "mysqlId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    description text,
    "databaseName" text NOT NULL,
    "databaseUser" text NOT NULL,
    "databasePassword" text NOT NULL,
    "rootPassword" text NOT NULL,
    "dockerImage" text NOT NULL,
    command text,
    env text,
    "memoryReservation" text,
    "memoryLimit" text,
    "cpuReservation" text,
    "cpuLimit" text,
    "externalPort" integer,
    "applicationStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "createdAt" text NOT NULL,
    "serverId" text,
    "healthCheckSwarm" json,
    "restartPolicySwarm" json,
    "placementSwarm" json,
    "updateConfigSwarm" json,
    "rollbackConfigSwarm" json,
    "modeSwarm" json,
    "labelsSwarm" json,
    "networkSwarm" json,
    replicas integer DEFAULT 1 NOT NULL,
    "environmentId" text NOT NULL,
    "stopGracePeriodSwarm" bigint,
    "endpointSpecSwarm" json,
    args text[],
    "ulimitsSwarm" json,
    "networkIds" text[] DEFAULT '{}'::text[],
    "detachDokployNetwork" boolean DEFAULT false NOT NULL,
    "shmSize" text,
    "logDriverSwarm" json,
    "assignedTo" text
);

CREATE TABLE public.network (
    "networkId" text NOT NULL,
    name text NOT NULL,
    driver public."networkDriver" DEFAULT 'bridge'::public."networkDriver" NOT NULL,
    internal boolean DEFAULT false NOT NULL,
    attachable boolean DEFAULT false NOT NULL,
    "enableIPv4" boolean DEFAULT true NOT NULL,
    "enableIPv6" boolean DEFAULT false NOT NULL,
    ipam jsonb DEFAULT '{}'::jsonb,
    "createdAt" text NOT NULL,
    "organizationId" text NOT NULL,
    "serverId" text,
    mtu integer,
    "dockerId" text
);

CREATE TABLE public.notification (
    "notificationId" text NOT NULL,
    name text NOT NULL,
    "appDeploy" boolean DEFAULT false NOT NULL,
    "appBuildError" boolean DEFAULT false NOT NULL,
    "databaseBackup" boolean DEFAULT false NOT NULL,
    "dokployRestart" boolean DEFAULT false NOT NULL,
    "notificationType" public."notificationType" NOT NULL,
    "createdAt" text NOT NULL,
    "slackId" text,
    "telegramId" text,
    "discordId" text,
    "emailId" text,
    "dockerCleanup" boolean DEFAULT false NOT NULL,
    "gotifyId" text,
    "serverThreshold" boolean DEFAULT false NOT NULL,
    "organizationId" text NOT NULL,
    "ntfyId" text,
    "larkId" text,
    "volumeBackup" boolean DEFAULT false NOT NULL,
    "customId" text,
    "pushoverId" text,
    "resendId" text,
    "teamsId" text,
    "mattermostId" text,
    "dokployBackup" boolean DEFAULT false NOT NULL
);

CREATE TABLE public.ntfy (
    "ntfyId" text NOT NULL,
    "serverUrl" text NOT NULL,
    topic text NOT NULL,
    "accessToken" text,
    priority integer DEFAULT 3 NOT NULL
);

CREATE TABLE public.organization (
    id text NOT NULL,
    name text NOT NULL,
    slug text,
    logo text,
    created_at timestamp without time zone NOT NULL,
    metadata text,
    owner_id text NOT NULL,
    default_role text,
    require_sensitive_action_verification boolean DEFAULT false NOT NULL,
    sign_in_requirement text DEFAULT 'none'::text NOT NULL
);

CREATE TABLE public.organization_role (
    id text NOT NULL,
    organization_id text NOT NULL,
    role text NOT NULL,
    permission text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone,
    allowed_domains text[],
    require_https boolean DEFAULT false NOT NULL
);

CREATE TABLE public.passkey (
    id text NOT NULL,
    name text,
    public_key text NOT NULL,
    user_id text NOT NULL,
    credential_id text NOT NULL,
    counter integer NOT NULL,
    device_type text NOT NULL,
    backed_up boolean NOT NULL,
    transports text,
    created_at timestamp without time zone,
    aaguid text
);

CREATE TABLE public.patch (
    "patchId" text NOT NULL,
    type public."patchType" DEFAULT 'update'::public."patchType" NOT NULL,
    "filePath" text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    content text NOT NULL,
    "createdAt" text NOT NULL,
    "updatedAt" text,
    "applicationId" text,
    "composeId" text
);

CREATE TABLE public.port (
    "portId" text NOT NULL,
    "publishedPort" integer NOT NULL,
    "targetPort" integer NOT NULL,
    protocol public."protocolType" NOT NULL,
    "applicationId" text NOT NULL,
    "publishMode" public."publishModeType" DEFAULT 'host'::public."publishModeType" NOT NULL
);

CREATE TABLE public.postgres (
    "postgresId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    "databaseName" text NOT NULL,
    "databaseUser" text NOT NULL,
    "databasePassword" text NOT NULL,
    description text,
    "dockerImage" text NOT NULL,
    command text,
    env text,
    "memoryReservation" text,
    "externalPort" integer,
    "memoryLimit" text,
    "cpuReservation" text,
    "cpuLimit" text,
    "applicationStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "createdAt" text NOT NULL,
    "serverId" text,
    "healthCheckSwarm" json,
    "restartPolicySwarm" json,
    "placementSwarm" json,
    "updateConfigSwarm" json,
    "rollbackConfigSwarm" json,
    "modeSwarm" json,
    "labelsSwarm" json,
    "networkSwarm" json,
    replicas integer DEFAULT 1 NOT NULL,
    "environmentId" text NOT NULL,
    "stopGracePeriodSwarm" bigint,
    "endpointSpecSwarm" json,
    args text[],
    "ulimitsSwarm" json,
    "networkIds" text[] DEFAULT '{}'::text[],
    "detachDokployNetwork" boolean DEFAULT false NOT NULL,
    "shmSize" text,
    "logDriverSwarm" json,
    "assignedTo" text
);

CREATE TABLE public.preview_deployments (
    "previewDeploymentId" text NOT NULL,
    branch text NOT NULL,
    "pullRequestId" text NOT NULL,
    "pullRequestNumber" text NOT NULL,
    "pullRequestURL" text NOT NULL,
    "pullRequestTitle" text NOT NULL,
    "pullRequestCommentId" text NOT NULL,
    "previewStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "appName" text NOT NULL,
    "applicationId" text NOT NULL,
    "domainId" text,
    "createdAt" text NOT NULL,
    "expiresAt" text
);

CREATE TABLE public.project (
    "projectId" text NOT NULL,
    name text NOT NULL,
    description text,
    "createdAt" text NOT NULL,
    env text DEFAULT ''::text NOT NULL,
    "organizationId" text NOT NULL,
    "assignedTo" text
);

CREATE TABLE public.project_tag (
    id text NOT NULL,
    "projectId" text NOT NULL,
    "tagId" text NOT NULL
);

CREATE TABLE public.pushover (
    "pushoverId" text NOT NULL,
    "userKey" text NOT NULL,
    "apiToken" text NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    retry integer,
    expire integer
);

CREATE TABLE public.redirect (
    "redirectId" text NOT NULL,
    regex text NOT NULL,
    replacement text NOT NULL,
    permanent boolean DEFAULT false NOT NULL,
    "uniqueConfigKey" integer NOT NULL,
    "createdAt" text NOT NULL,
    "applicationId" text NOT NULL
);

CREATE SEQUENCE public."redirect_uniqueConfigKey_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public."redirect_uniqueConfigKey_seq" OWNED BY public.redirect."uniqueConfigKey";

CREATE TABLE public.redis (
    "redisId" text NOT NULL,
    name text NOT NULL,
    "appName" text NOT NULL,
    description text,
    password text NOT NULL,
    "dockerImage" text NOT NULL,
    command text,
    env text,
    "memoryReservation" text,
    "memoryLimit" text,
    "cpuReservation" text,
    "cpuLimit" text,
    "externalPort" integer,
    "createdAt" text NOT NULL,
    "applicationStatus" public."applicationStatus" DEFAULT 'idle'::public."applicationStatus" NOT NULL,
    "serverId" text,
    "healthCheckSwarm" json,
    "restartPolicySwarm" json,
    "placementSwarm" json,
    "updateConfigSwarm" json,
    "rollbackConfigSwarm" json,
    "modeSwarm" json,
    "labelsSwarm" json,
    "networkSwarm" json,
    replicas integer DEFAULT 1 NOT NULL,
    "environmentId" text NOT NULL,
    "stopGracePeriodSwarm" bigint,
    "endpointSpecSwarm" json,
    args text[],
    "ulimitsSwarm" json,
    "networkIds" text[] DEFAULT '{}'::text[],
    "detachDokployNetwork" boolean DEFAULT false NOT NULL,
    "shmSize" text,
    "logDriverSwarm" json,
    "assignedTo" text
);

CREATE TABLE public.registry (
    "registryId" text NOT NULL,
    "registryName" text NOT NULL,
    username text NOT NULL,
    password text NOT NULL,
    "registryUrl" text DEFAULT ''::text NOT NULL,
    "createdAt" text NOT NULL,
    "selfHosted" public."RegistryType" DEFAULT 'cloud'::public."RegistryType" NOT NULL,
    "imagePrefix" text,
    "organizationId" text NOT NULL
);

CREATE TABLE public.resend (
    "resendId" text NOT NULL,
    "apiKey" text NOT NULL,
    "fromAddress" text NOT NULL,
    "toAddress" text[] NOT NULL
);

CREATE TABLE public.rollback (
    "rollbackId" text NOT NULL,
    "deploymentId" text NOT NULL,
    version integer NOT NULL,
    image text,
    "createdAt" text NOT NULL,
    "fullContext" jsonb
);

CREATE SEQUENCE public.rollback_version_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.rollback_version_seq OWNED BY public.rollback.version;

CREATE TABLE public.sandbox (
    "sandboxId" text NOT NULL,
    name text NOT NULL,
    "organizationId" text NOT NULL,
    "serverId" text,
    image text NOT NULL,
    template text,
    "containerId" text,
    status public."sandboxStatus" DEFAULT 'creating'::public."sandboxStatus" NOT NULL,
    cpu real DEFAULT 1 NOT NULL,
    "memoryMb" integer DEFAULT 512 NOT NULL,
    "pidsLimit" integer DEFAULT 256 NOT NULL,
    "timeoutMs" integer DEFAULT 300000 NOT NULL,
    "expiresAt" timestamp with time zone,
    "deadlineAt" timestamp with time zone NOT NULL,
    "lastActivityAt" timestamp with time zone,
    "networkMode" public."sandboxNetworkMode" DEFAULT 'isolated'::public."sandboxNetworkMode" NOT NULL,
    "envVars" text,
    workdir text DEFAULT '/home/user'::text NOT NULL,
    "user" text,
    runtime text,
    "createdAt" text NOT NULL,
    "killedAt" timestamp with time zone
);

CREATE TABLE public.schedule (
    "scheduleId" text NOT NULL,
    name text NOT NULL,
    "cronExpression" text NOT NULL,
    "appName" text NOT NULL,
    "serviceName" text,
    "shellType" public."shellType" DEFAULT 'bash'::public."shellType" NOT NULL,
    "scheduleType" public."scheduleType" DEFAULT 'application'::public."scheduleType" NOT NULL,
    command text NOT NULL,
    script text,
    "applicationId" text,
    "composeId" text,
    "serverId" text,
    enabled boolean DEFAULT true NOT NULL,
    "createdAt" text NOT NULL,
    timezone text,
    description text,
    "organizationId" text
);

CREATE TABLE public.scim_provider (
    id text NOT NULL,
    provider_id text NOT NULL,
    scim_token text NOT NULL,
    organization_id text
);

CREATE TABLE public.security (
    "securityId" text NOT NULL,
    username text NOT NULL,
    password text NOT NULL,
    "createdAt" text NOT NULL,
    "applicationId" text NOT NULL
);

CREATE TABLE public.server (
    "serverId" text NOT NULL,
    name text NOT NULL,
    description text,
    "ipAddress" text NOT NULL,
    port integer NOT NULL,
    username text DEFAULT 'root'::text NOT NULL,
    "appName" text NOT NULL,
    "enableDockerCleanup" boolean DEFAULT false NOT NULL,
    "createdAt" text NOT NULL,
    "sshKeyId" text,
    "serverStatus" public."serverStatus" DEFAULT 'active'::public."serverStatus" NOT NULL,
    command text DEFAULT ''::text NOT NULL,
    "metricsConfig" jsonb DEFAULT '{"server": {"port": 4500, "type": "Remote", "token": "", "cronJob": "", "thresholds": {"cpu": 0, "memory": 0}, "refreshRate": 60, "urlCallback": "", "retentionDays": 2}, "containers": {"services": {"exclude": [], "include": []}, "refreshRate": 60}}'::jsonb NOT NULL,
    "organizationId" text NOT NULL,
    "serverType" public."serverType" DEFAULT 'deploy'::public."serverType" NOT NULL,
    "buildsConcurrency" integer DEFAULT 1 NOT NULL,
    "telemetryProviderIds" text[] DEFAULT ARRAY[]::text[] NOT NULL
);

CREATE TABLE public.session (
    id text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    token text NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL,
    ip_address text,
    user_agent text,
    user_id text NOT NULL,
    impersonated_by text,
    active_organization_id text,
    sensitive_verified_at timestamp without time zone,
    auth_method text,
    auth_provider_id text
);

CREATE TABLE public.slack (
    "slackId" text NOT NULL,
    "webhookUrl" text NOT NULL,
    channel text
);

CREATE TABLE public."ssh-key" (
    "sshKeyId" text NOT NULL,
    "publicKey" text NOT NULL,
    name text NOT NULL,
    description text,
    "createdAt" text NOT NULL,
    "lastUsedAt" text,
    "privateKey" text DEFAULT ''::text NOT NULL,
    "organizationId" text NOT NULL
);

CREATE TABLE public.sso_provider (
    id text NOT NULL,
    issuer text NOT NULL,
    oidc_config text,
    saml_config text,
    provider_id text NOT NULL,
    user_id text,
    organization_id text,
    domain text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    domain_verified boolean DEFAULT true NOT NULL
);

CREATE TABLE public.tag (
    "tagId" text NOT NULL,
    name text NOT NULL,
    color text,
    "createdAt" text NOT NULL,
    "organizationId" text NOT NULL
);

CREATE TABLE public.teams (
    "teamsId" text NOT NULL,
    "webhookUrl" text NOT NULL
);

CREATE TABLE public.telegram (
    "telegramId" text NOT NULL,
    "botToken" text NOT NULL,
    "chatId" text NOT NULL,
    "messageThreadId" text
);

CREATE TABLE public."telemetryProvider" (
    "telemetryProviderId" text NOT NULL,
    name text NOT NULL,
    "providerType" public."TelemetryProviderType" NOT NULL,
    signals text[] NOT NULL,
    endpoint text,
    "apiKey" text,
    "apiSecret" text,
    "extraConfig" jsonb,
    enabled boolean DEFAULT true NOT NULL,
    "createdAt" text NOT NULL,
    "organizationId" text NOT NULL
);

CREATE TABLE public.two_factor (
    id text NOT NULL,
    secret text NOT NULL,
    backup_codes text NOT NULL,
    user_id text NOT NULL,
    verified boolean DEFAULT true NOT NULL,
    failed_verification_count integer DEFAULT 0 NOT NULL,
    locked_until timestamp without time zone
);

CREATE TABLE public."user" (
    id text NOT NULL,
    "firstName" text DEFAULT ''::text NOT NULL,
    "isRegistered" boolean DEFAULT false NOT NULL,
    "expirationDate" text NOT NULL,
    "createdAt" text NOT NULL,
    two_factor_enabled boolean DEFAULT false NOT NULL,
    email text NOT NULL,
    email_verified boolean NOT NULL,
    image text,
    banned boolean,
    ban_reason text,
    ban_expires timestamp without time zone,
    updated_at timestamp without time zone NOT NULL,
    "enableLogRotation" boolean DEFAULT false NOT NULL,
    "enablePaidFeatures" boolean DEFAULT false NOT NULL,
    "stripeCustomerId" text,
    "stripeSubscriptionId" text,
    "serversQuantity" integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    "allowImpersonation" boolean DEFAULT false NOT NULL,
    role text DEFAULT 'user'::text NOT NULL,
    "lastName" text DEFAULT ''::text NOT NULL,
    "enableEnterpriseFeatures" boolean DEFAULT false NOT NULL,
    "licenseKey" text,
    "isValidEnterpriseLicense" boolean DEFAULT false NOT NULL,
    "trustedOrigins" text[],
    "bookmarkedTemplates" text[] DEFAULT ARRAY[]::text[],
    "isEnterpriseCloud" boolean DEFAULT false NOT NULL,
    "sendInvoiceNotifications" boolean DEFAULT false NOT NULL,
    "onboardingCompletedAt" timestamp without time zone,
    "onboardingStep" text,
    "onboardingReturnEmails" integer DEFAULT 0 NOT NULL,
    "trialPlanPromptSubscriptionId" text,
    "serverSetupFailedEmailAt" timestamp without time zone,
    "serverConnectFailure" text,
    "lastSessionAt" timestamp without time zone,
    "deactivatedAt" timestamp without time zone
);

CREATE TABLE public.vault_provider (
    "vaultProviderId" text NOT NULL,
    name text NOT NULL,
    "providerType" public."VaultProviderType" NOT NULL,
    config jsonb NOT NULL,
    assignments jsonb DEFAULT '[]'::jsonb NOT NULL,
    "organizationId" text NOT NULL,
    "createdAt" text NOT NULL
);

CREATE TABLE public.verification (
    id text NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone,
    updated_at timestamp without time zone
);

CREATE TABLE public.volume_backup (
    "volumeBackupId" text NOT NULL,
    name text NOT NULL,
    "volumeName" text NOT NULL,
    prefix text NOT NULL,
    "serviceType" public."serviceType" DEFAULT 'application'::public."serviceType" NOT NULL,
    "appName" text NOT NULL,
    "serviceName" text,
    "turnOff" boolean DEFAULT false NOT NULL,
    "cronExpression" text NOT NULL,
    "keepLatestCount" integer,
    enabled boolean,
    "applicationId" text,
    "postgresId" text,
    "mariadbId" text,
    "mongoId" text,
    "mysqlId" text,
    "redisId" text,
    "composeId" text,
    "createdAt" text NOT NULL,
    "destinationId" text NOT NULL,
    "libsqlId" text
);

CREATE TABLE public."webServerSettings" (
    id text NOT NULL,
    "serverIp" text,
    "certificateType" public."certificateType" DEFAULT 'none'::public."certificateType" NOT NULL,
    https boolean DEFAULT false NOT NULL,
    host text,
    "letsEncryptEmail" text,
    "sshPrivateKey" text,
    "enableDockerCleanup" boolean DEFAULT true NOT NULL,
    "logCleanupCron" text DEFAULT '0 0 * * *'::text,
    "metricsConfig" jsonb DEFAULT '{"server": {"port": 4500, "type": "Dokploy", "token": "", "cronJob": "", "thresholds": {"cpu": 0, "memory": 0}, "refreshRate": 60, "urlCallback": "", "retentionDays": 2}, "containers": {"services": {"exclude": [], "include": []}, "refreshRate": 60}}'::jsonb NOT NULL,
    "cleanupCacheApplications" boolean DEFAULT false NOT NULL,
    "cleanupCacheOnPreviews" boolean DEFAULT false NOT NULL,
    "cleanupCacheOnCompose" boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    "whitelabelingConfig" jsonb DEFAULT '{"appName": null, "docsUrl": null, "logoUrl": null, "customCss": null, "faviconUrl": null, "footerText": null, "ogImageUrl": null, "supportUrl": null, "loginLogoUrl": null, "logoLightUrl": null, "supportEmail": null, "appDescription": null, "errorPageTitle": null, "faviconLightUrl": null, "dualModeBranding": false, "loginLogoLightUrl": null, "passwordResetGuide": null, "errorPageDescription": null}'::jsonb,
    "remoteServersOnly" boolean DEFAULT false NOT NULL,
    "enforceSSO" boolean DEFAULT false NOT NULL,
    "buildsConcurrency" integer DEFAULT 1 NOT NULL,
    "telemetryProviderIds" text[] DEFAULT ARRAY[]::text[] NOT NULL,
    "vectorAgentOrganizationId" text,
    "instanceOwnerId" text,
    "pendingOwnerId" text,
    "pendingOwnerExpiresAt" timestamp without time zone
);

ALTER TABLE ONLY public.domain ALTER COLUMN "uniqueConfigKey" SET DEFAULT nextval('public."domain_uniqueConfigKey_seq"'::regclass);

ALTER TABLE ONLY public.redirect ALTER COLUMN "uniqueConfigKey" SET DEFAULT nextval('public."redirect_uniqueConfigKey_seq"'::regclass);

ALTER TABLE ONLY public.rollback ALTER COLUMN version SET DEFAULT nextval('public.rollback_version_seq'::regclass);

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai
    ADD CONSTRAINT ai_pkey PRIMARY KEY ("aiId");

ALTER TABLE ONLY public.apikey
    ADD CONSTRAINT apikey_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.application
    ADD CONSTRAINT application_pkey PRIMARY KEY ("applicationId");

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT backup_pkey PRIMARY KEY ("backupId");

ALTER TABLE ONLY public.bitbucket
    ADD CONSTRAINT bitbucket_pkey PRIMARY KEY ("bitbucketId");

ALTER TABLE ONLY public.certificate
    ADD CONSTRAINT "certificate_certificatePath_unique" UNIQUE ("certificatePath");

ALTER TABLE ONLY public.certificate
    ADD CONSTRAINT certificate_pkey PRIMARY KEY ("certificateId");

ALTER TABLE ONLY public.cloud_server
    ADD CONSTRAINT cloud_server_pkey PRIMARY KEY ("cloudServerId");

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT compose_pkey PRIMARY KEY ("composeId");

ALTER TABLE ONLY public.custom
    ADD CONSTRAINT custom_pkey PRIMARY KEY ("customId");

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT deployment_pkey PRIMARY KEY ("deploymentId");

ALTER TABLE ONLY public.destination
    ADD CONSTRAINT destination_pkey PRIMARY KEY ("destinationId");

ALTER TABLE ONLY public.discord
    ADD CONSTRAINT discord_pkey PRIMARY KEY ("discordId");

ALTER TABLE ONLY public.dns_provider
    ADD CONSTRAINT dns_provider_pkey PRIMARY KEY ("dnsProviderId");

ALTER TABLE ONLY public.domain
    ADD CONSTRAINT domain_pkey PRIMARY KEY ("domainId");

ALTER TABLE ONLY public.email
    ADD CONSTRAINT email_pkey PRIMARY KEY ("emailId");

ALTER TABLE ONLY public.environment
    ADD CONSTRAINT environment_pkey PRIMARY KEY ("environmentId");

ALTER TABLE ONLY public.forward_auth_settings
    ADD CONSTRAINT forward_auth_settings_pkey PRIMARY KEY ("forwardAuthSettingsId");

ALTER TABLE ONLY public.forward_auth_settings
    ADD CONSTRAINT "forward_auth_settings_serverId_unique" UNIQUE ("serverId");

ALTER TABLE ONLY public.git_provider
    ADD CONSTRAINT git_provider_pkey PRIMARY KEY ("gitProviderId");

ALTER TABLE ONLY public.gitea
    ADD CONSTRAINT gitea_pkey PRIMARY KEY ("giteaId");

ALTER TABLE ONLY public.github
    ADD CONSTRAINT github_pkey PRIMARY KEY ("githubId");

ALTER TABLE ONLY public.gitlab
    ADD CONSTRAINT gitlab_pkey PRIMARY KEY ("gitlabId");

ALTER TABLE ONLY public.gotify
    ADD CONSTRAINT gotify_pkey PRIMARY KEY ("gotifyId");

ALTER TABLE ONLY public.invitation
    ADD CONSTRAINT invitation_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.lark
    ADD CONSTRAINT lark_pkey PRIMARY KEY ("larkId");

ALTER TABLE ONLY public.libsql
    ADD CONSTRAINT "libsql_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.libsql
    ADD CONSTRAINT libsql_pkey PRIMARY KEY ("libsqlId");

ALTER TABLE ONLY public.mariadb
    ADD CONSTRAINT "mariadb_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.mariadb
    ADD CONSTRAINT mariadb_pkey PRIMARY KEY ("mariadbId");

ALTER TABLE ONLY public.mattermost
    ADD CONSTRAINT mattermost_pkey PRIMARY KEY ("mattermostId");

ALTER TABLE ONLY public.member
    ADD CONSTRAINT member_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mongo
    ADD CONSTRAINT "mongo_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.mongo
    ADD CONSTRAINT mongo_pkey PRIMARY KEY ("mongoId");

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT mount_pkey PRIMARY KEY ("mountId");

ALTER TABLE ONLY public.mysql
    ADD CONSTRAINT "mysql_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.mysql
    ADD CONSTRAINT mysql_pkey PRIMARY KEY ("mysqlId");

ALTER TABLE ONLY public.network
    ADD CONSTRAINT network_pkey PRIMARY KEY ("networkId");

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT notification_pkey PRIMARY KEY ("notificationId");

ALTER TABLE ONLY public.ntfy
    ADD CONSTRAINT ntfy_pkey PRIMARY KEY ("ntfyId");

ALTER TABLE ONLY public.organization
    ADD CONSTRAINT organization_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.organization_role
    ADD CONSTRAINT organization_role_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.organization
    ADD CONSTRAINT organization_slug_unique UNIQUE (slug);

ALTER TABLE ONLY public.passkey
    ADD CONSTRAINT passkey_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.patch
    ADD CONSTRAINT patch_filepath_application_unique UNIQUE ("filePath", "applicationId");

ALTER TABLE ONLY public.patch
    ADD CONSTRAINT patch_filepath_compose_unique UNIQUE ("filePath", "composeId");

ALTER TABLE ONLY public.patch
    ADD CONSTRAINT patch_pkey PRIMARY KEY ("patchId");

ALTER TABLE ONLY public.port
    ADD CONSTRAINT port_pkey PRIMARY KEY ("portId");

ALTER TABLE ONLY public.postgres
    ADD CONSTRAINT "postgres_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.postgres
    ADD CONSTRAINT postgres_pkey PRIMARY KEY ("postgresId");

ALTER TABLE ONLY public.preview_deployments
    ADD CONSTRAINT "preview_deployments_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.preview_deployments
    ADD CONSTRAINT preview_deployments_pkey PRIMARY KEY ("previewDeploymentId");

ALTER TABLE ONLY public.project
    ADD CONSTRAINT project_pkey PRIMARY KEY ("projectId");

ALTER TABLE ONLY public.project_tag
    ADD CONSTRAINT project_tag_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pushover
    ADD CONSTRAINT pushover_pkey PRIMARY KEY ("pushoverId");

ALTER TABLE ONLY public.redirect
    ADD CONSTRAINT redirect_pkey PRIMARY KEY ("redirectId");

ALTER TABLE ONLY public.redis
    ADD CONSTRAINT "redis_appName_unique" UNIQUE ("appName");

ALTER TABLE ONLY public.redis
    ADD CONSTRAINT redis_pkey PRIMARY KEY ("redisId");

ALTER TABLE ONLY public.registry
    ADD CONSTRAINT registry_pkey PRIMARY KEY ("registryId");

ALTER TABLE ONLY public.resend
    ADD CONSTRAINT resend_pkey PRIMARY KEY ("resendId");

ALTER TABLE ONLY public.rollback
    ADD CONSTRAINT rollback_pkey PRIMARY KEY ("rollbackId");

ALTER TABLE ONLY public.sandbox
    ADD CONSTRAINT sandbox_pkey PRIMARY KEY ("sandboxId");

ALTER TABLE ONLY public.schedule
    ADD CONSTRAINT schedule_pkey PRIMARY KEY ("scheduleId");

ALTER TABLE ONLY public.scim_provider
    ADD CONSTRAINT scim_provider_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scim_provider
    ADD CONSTRAINT scim_provider_provider_id_unique UNIQUE (provider_id);

ALTER TABLE ONLY public.scim_provider
    ADD CONSTRAINT scim_provider_scim_token_unique UNIQUE (scim_token);

ALTER TABLE ONLY public.security
    ADD CONSTRAINT security_pkey PRIMARY KEY ("securityId");

ALTER TABLE ONLY public.security
    ADD CONSTRAINT "security_username_applicationId_unique" UNIQUE (username, "applicationId");

ALTER TABLE ONLY public.server
    ADD CONSTRAINT server_pkey PRIMARY KEY ("serverId");

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_temp_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_token_unique UNIQUE (token);

ALTER TABLE ONLY public.slack
    ADD CONSTRAINT slack_pkey PRIMARY KEY ("slackId");

ALTER TABLE ONLY public."ssh-key"
    ADD CONSTRAINT "ssh-key_pkey" PRIMARY KEY ("sshKeyId");

ALTER TABLE ONLY public.sso_provider
    ADD CONSTRAINT sso_provider_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sso_provider
    ADD CONSTRAINT sso_provider_provider_id_unique UNIQUE (provider_id);

ALTER TABLE ONLY public.tag
    ADD CONSTRAINT tag_pkey PRIMARY KEY ("tagId");

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_pkey PRIMARY KEY ("teamsId");

ALTER TABLE ONLY public.telegram
    ADD CONSTRAINT telegram_pkey PRIMARY KEY ("telegramId");

ALTER TABLE ONLY public."telemetryProvider"
    ADD CONSTRAINT "telemetryProvider_pkey" PRIMARY KEY ("telemetryProviderId");

ALTER TABLE ONLY public.two_factor
    ADD CONSTRAINT two_factor_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tag
    ADD CONSTRAINT unique_org_tag_name UNIQUE ("organizationId", name);

ALTER TABLE ONLY public.project_tag
    ADD CONSTRAINT unique_project_tag UNIQUE ("projectId", "tagId");

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_email_unique UNIQUE (email);

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_temp_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vault_provider
    ADD CONSTRAINT vault_provider_pkey PRIMARY KEY ("vaultProviderId");

ALTER TABLE ONLY public.verification
    ADD CONSTRAINT verification_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT volume_backup_pkey PRIMARY KEY ("volumeBackupId");

ALTER TABLE ONLY public."webServerSettings"
    ADD CONSTRAINT "webServerSettings_pkey" PRIMARY KEY (id);

CREATE INDEX "auditLog_createdAt_idx" ON public.audit_log USING btree (created_at);

CREATE INDEX "auditLog_organizationId_idx" ON public.audit_log USING btree (organization_id);

CREATE INDEX "auditLog_userId_idx" ON public.audit_log USING btree (user_id);

CREATE UNIQUE INDEX dns_provider_org_name_idx ON public.dns_provider USING btree ("organizationId", name);

CREATE INDEX idx_certificate_organization ON public.certificate USING btree ("organizationId");

CREATE INDEX idx_destination_organization ON public.destination USING btree ("organizationId");

CREATE INDEX idx_git_provider_organization ON public.git_provider USING btree ("organizationId");

CREATE INDEX idx_notification_organization ON public.notification USING btree ("organizationId");

CREATE INDEX idx_project_organization ON public.project USING btree ("organizationId");

CREATE INDEX idx_registry_organization ON public.registry USING btree ("organizationId");

CREATE INDEX idx_server_organization ON public.server USING btree ("organizationId");

CREATE INDEX idx_sshkey_organization ON public."ssh-key" USING btree ("organizationId");

CREATE INDEX "organizationRole_organizationId_idx" ON public.organization_role USING btree (organization_id);

CREATE INDEX "organizationRole_role_idx" ON public.organization_role USING btree (role);

CREATE INDEX "passkey_credentialID_idx" ON public.passkey USING btree (credential_id);

CREATE INDEX "passkey_userId_idx" ON public.passkey USING btree (user_id);

CREATE UNIQUE INDEX vault_provider_org_name_idx ON public.vault_provider USING btree ("organizationId", name);

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai
    ADD CONSTRAINT "ai_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.apikey
    ADD CONSTRAINT apikey_reference_id_user_id_fk FOREIGN KEY (reference_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_bitbucketId_bitbucket_bitbucketId_fk" FOREIGN KEY ("bitbucketId") REFERENCES public.bitbucket("bitbucketId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_buildRegistryId_registry_registryId_fk" FOREIGN KEY ("buildRegistryId") REFERENCES public.registry("registryId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_buildServerId_server_serverId_fk" FOREIGN KEY ("buildServerId") REFERENCES public.server("serverId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_customGitSSHKeyId_ssh-key_sshKeyId_fk" FOREIGN KEY ("customGitSSHKeyId") REFERENCES public."ssh-key"("sshKeyId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_giteaId_gitea_giteaId_fk" FOREIGN KEY ("giteaId") REFERENCES public.gitea("giteaId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_githubId_github_githubId_fk" FOREIGN KEY ("githubId") REFERENCES public.github("githubId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_gitlabId_gitlab_gitlabId_fk" FOREIGN KEY ("gitlabId") REFERENCES public.gitlab("gitlabId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_registryId_registry_registryId_fk" FOREIGN KEY ("registryId") REFERENCES public.registry("registryId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_rollbackRegistryId_registry_registryId_fk" FOREIGN KEY ("rollbackRegistryId") REFERENCES public.registry("registryId") ON DELETE SET NULL;

ALTER TABLE ONLY public.application
    ADD CONSTRAINT "application_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_organization_id_organization_id_fk FOREIGN KEY (organization_id) REFERENCES public.organization(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES public.compose("composeId") ON DELETE CASCADE;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_destinationId_destination_destinationId_fk" FOREIGN KEY ("destinationId") REFERENCES public.destination("destinationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_libsqlId_libsql_libsqlId_fk" FOREIGN KEY ("libsqlId") REFERENCES public.libsql("libsqlId") ON DELETE CASCADE;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_mariadbId_mariadb_mariadbId_fk" FOREIGN KEY ("mariadbId") REFERENCES public.mariadb("mariadbId") ON DELETE CASCADE;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_mongoId_mongo_mongoId_fk" FOREIGN KEY ("mongoId") REFERENCES public.mongo("mongoId") ON DELETE CASCADE;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_mysqlId_mysql_mysqlId_fk" FOREIGN KEY ("mysqlId") REFERENCES public.mysql("mysqlId") ON DELETE CASCADE;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_postgresId_postgres_postgresId_fk" FOREIGN KEY ("postgresId") REFERENCES public.postgres("postgresId") ON DELETE CASCADE;

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES public."user"(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.bitbucket
    ADD CONSTRAINT "bitbucket_gitProviderId_git_provider_gitProviderId_fk" FOREIGN KEY ("gitProviderId") REFERENCES public.git_provider("gitProviderId") ON DELETE CASCADE;

ALTER TABLE ONLY public.certificate
    ADD CONSTRAINT "certificate_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.certificate
    ADD CONSTRAINT "certificate_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.cloud_server
    ADD CONSTRAINT "cloud_server_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cloud_server
    ADD CONSTRAINT "cloud_server_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE SET NULL;

ALTER TABLE ONLY public.cloud_server
    ADD CONSTRAINT "cloud_server_sshKeyId_ssh-key_sshKeyId_fk" FOREIGN KEY ("sshKeyId") REFERENCES public."ssh-key"("sshKeyId") ON DELETE SET NULL;

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT "compose_bitbucketId_bitbucket_bitbucketId_fk" FOREIGN KEY ("bitbucketId") REFERENCES public.bitbucket("bitbucketId") ON DELETE SET NULL;

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT "compose_customGitSSHKeyId_ssh-key_sshKeyId_fk" FOREIGN KEY ("customGitSSHKeyId") REFERENCES public."ssh-key"("sshKeyId") ON DELETE SET NULL;

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT "compose_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT "compose_giteaId_gitea_giteaId_fk" FOREIGN KEY ("giteaId") REFERENCES public.gitea("giteaId") ON DELETE SET NULL;

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT "compose_githubId_github_githubId_fk" FOREIGN KEY ("githubId") REFERENCES public.github("githubId") ON DELETE SET NULL;

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT "compose_gitlabId_gitlab_gitlabId_fk" FOREIGN KEY ("gitlabId") REFERENCES public.gitlab("gitlabId") ON DELETE SET NULL;

ALTER TABLE ONLY public.compose
    ADD CONSTRAINT "compose_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_backupId_backup_backupId_fk" FOREIGN KEY ("backupId") REFERENCES public.backup("backupId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_buildServerId_server_serverId_fk" FOREIGN KEY ("buildServerId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES public.compose("composeId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_previewDeploymentId_preview_deployments_previewDeplo" FOREIGN KEY ("previewDeploymentId") REFERENCES public.preview_deployments("previewDeploymentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_rollbackId_rollback_rollbackId_fk" FOREIGN KEY ("rollbackId") REFERENCES public.rollback("rollbackId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_scheduleId_schedule_scheduleId_fk" FOREIGN KEY ("scheduleId") REFERENCES public.schedule("scheduleId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_volumeBackupId_volume_backup_volumeBackupId_fk" FOREIGN KEY ("volumeBackupId") REFERENCES public.volume_backup("volumeBackupId") ON DELETE CASCADE;

ALTER TABLE ONLY public.destination
    ADD CONSTRAINT "destination_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dns_provider
    ADD CONSTRAINT "dns_provider_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.domain
    ADD CONSTRAINT "domain_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.domain
    ADD CONSTRAINT "domain_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES public.compose("composeId") ON DELETE CASCADE;

ALTER TABLE ONLY public.domain
    ADD CONSTRAINT "domain_previewDeploymentId_preview_deployments_previewDeploymen" FOREIGN KEY ("previewDeploymentId") REFERENCES public.preview_deployments("previewDeploymentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.environment
    ADD CONSTRAINT "environment_projectId_project_projectId_fk" FOREIGN KEY ("projectId") REFERENCES public.project("projectId") ON DELETE CASCADE;

ALTER TABLE ONLY public.forward_auth_settings
    ADD CONSTRAINT "forward_auth_settings_providerId_sso_provider_provider_id_fk" FOREIGN KEY ("providerId") REFERENCES public.sso_provider(provider_id) ON DELETE SET NULL;

ALTER TABLE ONLY public.forward_auth_settings
    ADD CONSTRAINT "forward_auth_settings_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.git_provider
    ADD CONSTRAINT "git_provider_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.git_provider
    ADD CONSTRAINT "git_provider_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.gitea
    ADD CONSTRAINT "gitea_gitProviderId_git_provider_gitProviderId_fk" FOREIGN KEY ("gitProviderId") REFERENCES public.git_provider("gitProviderId") ON DELETE CASCADE;

ALTER TABLE ONLY public.github
    ADD CONSTRAINT "github_gitProviderId_git_provider_gitProviderId_fk" FOREIGN KEY ("gitProviderId") REFERENCES public.git_provider("gitProviderId") ON DELETE CASCADE;

ALTER TABLE ONLY public.gitlab
    ADD CONSTRAINT "gitlab_gitProviderId_git_provider_gitProviderId_fk" FOREIGN KEY ("gitProviderId") REFERENCES public.git_provider("gitProviderId") ON DELETE CASCADE;

ALTER TABLE ONLY public.invitation
    ADD CONSTRAINT invitation_inviter_id_user_id_fk FOREIGN KEY (inviter_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.invitation
    ADD CONSTRAINT invitation_organization_id_organization_id_fk FOREIGN KEY (organization_id) REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.libsql
    ADD CONSTRAINT "libsql_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.libsql
    ADD CONSTRAINT "libsql_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mariadb
    ADD CONSTRAINT "mariadb_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mariadb
    ADD CONSTRAINT "mariadb_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.member
    ADD CONSTRAINT member_organization_id_organization_id_fk FOREIGN KEY (organization_id) REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.member
    ADD CONSTRAINT member_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mongo
    ADD CONSTRAINT "mongo_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mongo
    ADD CONSTRAINT "mongo_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES public.compose("composeId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_libsqlId_libsql_libsqlId_fk" FOREIGN KEY ("libsqlId") REFERENCES public.libsql("libsqlId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_mariadbId_mariadb_mariadbId_fk" FOREIGN KEY ("mariadbId") REFERENCES public.mariadb("mariadbId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_mongoId_mongo_mongoId_fk" FOREIGN KEY ("mongoId") REFERENCES public.mongo("mongoId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_mysqlId_mysql_mysqlId_fk" FOREIGN KEY ("mysqlId") REFERENCES public.mysql("mysqlId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_postgresId_postgres_postgresId_fk" FOREIGN KEY ("postgresId") REFERENCES public.postgres("postgresId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mount
    ADD CONSTRAINT "mount_redisId_redis_redisId_fk" FOREIGN KEY ("redisId") REFERENCES public.redis("redisId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mysql
    ADD CONSTRAINT "mysql_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.mysql
    ADD CONSTRAINT "mysql_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.network
    ADD CONSTRAINT "network_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.network
    ADD CONSTRAINT "network_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_customId_custom_customId_fk" FOREIGN KEY ("customId") REFERENCES public.custom("customId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_discordId_discord_discordId_fk" FOREIGN KEY ("discordId") REFERENCES public.discord("discordId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_emailId_email_emailId_fk" FOREIGN KEY ("emailId") REFERENCES public.email("emailId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_gotifyId_gotify_gotifyId_fk" FOREIGN KEY ("gotifyId") REFERENCES public.gotify("gotifyId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_larkId_lark_larkId_fk" FOREIGN KEY ("larkId") REFERENCES public.lark("larkId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_mattermostId_mattermost_mattermostId_fk" FOREIGN KEY ("mattermostId") REFERENCES public.mattermost("mattermostId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_ntfyId_ntfy_ntfyId_fk" FOREIGN KEY ("ntfyId") REFERENCES public.ntfy("ntfyId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_pushoverId_pushover_pushoverId_fk" FOREIGN KEY ("pushoverId") REFERENCES public.pushover("pushoverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_resendId_resend_resendId_fk" FOREIGN KEY ("resendId") REFERENCES public.resend("resendId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_slackId_slack_slackId_fk" FOREIGN KEY ("slackId") REFERENCES public.slack("slackId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_teamsId_teams_teamsId_fk" FOREIGN KEY ("teamsId") REFERENCES public.teams("teamsId") ON DELETE CASCADE;

ALTER TABLE ONLY public.notification
    ADD CONSTRAINT "notification_telegramId_telegram_telegramId_fk" FOREIGN KEY ("telegramId") REFERENCES public.telegram("telegramId") ON DELETE CASCADE;

ALTER TABLE ONLY public.organization
    ADD CONSTRAINT organization_owner_id_user_id_fk FOREIGN KEY (owner_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.organization_role
    ADD CONSTRAINT organization_role_organization_id_organization_id_fk FOREIGN KEY (organization_id) REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.passkey
    ADD CONSTRAINT passkey_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.patch
    ADD CONSTRAINT "patch_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.patch
    ADD CONSTRAINT "patch_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES public.compose("composeId") ON DELETE CASCADE;

ALTER TABLE ONLY public.port
    ADD CONSTRAINT "port_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.postgres
    ADD CONSTRAINT "postgres_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.postgres
    ADD CONSTRAINT "postgres_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.preview_deployments
    ADD CONSTRAINT "preview_deployments_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.preview_deployments
    ADD CONSTRAINT "preview_deployments_domainId_domain_domainId_fk" FOREIGN KEY ("domainId") REFERENCES public.domain("domainId") ON DELETE CASCADE;

ALTER TABLE ONLY public.project
    ADD CONSTRAINT "project_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.project_tag
    ADD CONSTRAINT "project_tag_projectId_project_projectId_fk" FOREIGN KEY ("projectId") REFERENCES public.project("projectId") ON DELETE CASCADE;

ALTER TABLE ONLY public.project_tag
    ADD CONSTRAINT "project_tag_tagId_tag_tagId_fk" FOREIGN KEY ("tagId") REFERENCES public.tag("tagId") ON DELETE CASCADE;

ALTER TABLE ONLY public.redirect
    ADD CONSTRAINT "redirect_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.redis
    ADD CONSTRAINT "redis_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES public.environment("environmentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.redis
    ADD CONSTRAINT "redis_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.registry
    ADD CONSTRAINT "registry_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rollback
    ADD CONSTRAINT "rollback_deploymentId_deployment_deploymentId_fk" FOREIGN KEY ("deploymentId") REFERENCES public.deployment("deploymentId") ON DELETE CASCADE;

ALTER TABLE ONLY public.sandbox
    ADD CONSTRAINT "sandbox_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sandbox
    ADD CONSTRAINT "sandbox_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.schedule
    ADD CONSTRAINT "schedule_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.schedule
    ADD CONSTRAINT "schedule_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES public.compose("composeId") ON DELETE CASCADE;

ALTER TABLE ONLY public.schedule
    ADD CONSTRAINT "schedule_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.schedule
    ADD CONSTRAINT "schedule_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES public.server("serverId") ON DELETE CASCADE;

ALTER TABLE ONLY public.scim_provider
    ADD CONSTRAINT scim_provider_organization_id_organization_id_fk FOREIGN KEY (organization_id) REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.security
    ADD CONSTRAINT "security_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.server
    ADD CONSTRAINT "server_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.server
    ADD CONSTRAINT "server_sshKeyId_ssh-key_sshKeyId_fk" FOREIGN KEY ("sshKeyId") REFERENCES public."ssh-key"("sshKeyId") ON DELETE SET NULL;

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."ssh-key"
    ADD CONSTRAINT "ssh-key_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sso_provider
    ADD CONSTRAINT sso_provider_organization_id_organization_id_fk FOREIGN KEY (organization_id) REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sso_provider
    ADD CONSTRAINT sso_provider_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.tag
    ADD CONSTRAINT "tag_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."telemetryProvider"
    ADD CONSTRAINT "telemetryProvider_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.two_factor
    ADD CONSTRAINT two_factor_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vault_provider
    ADD CONSTRAINT "vault_provider_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_applicationId_application_applicationId_fk" FOREIGN KEY ("applicationId") REFERENCES public.application("applicationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_composeId_compose_composeId_fk" FOREIGN KEY ("composeId") REFERENCES public.compose("composeId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_destinationId_destination_destinationId_fk" FOREIGN KEY ("destinationId") REFERENCES public.destination("destinationId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_libsqlId_libsql_libsqlId_fk" FOREIGN KEY ("libsqlId") REFERENCES public.libsql("libsqlId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_mariadbId_mariadb_mariadbId_fk" FOREIGN KEY ("mariadbId") REFERENCES public.mariadb("mariadbId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_mongoId_mongo_mongoId_fk" FOREIGN KEY ("mongoId") REFERENCES public.mongo("mongoId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_mysqlId_mysql_mysqlId_fk" FOREIGN KEY ("mysqlId") REFERENCES public.mysql("mysqlId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_postgresId_postgres_postgresId_fk" FOREIGN KEY ("postgresId") REFERENCES public.postgres("postgresId") ON DELETE CASCADE;

ALTER TABLE ONLY public.volume_backup
    ADD CONSTRAINT "volume_backup_redisId_redis_redisId_fk" FOREIGN KEY ("redisId") REFERENCES public.redis("redisId") ON DELETE CASCADE;

ALTER TABLE ONLY public."webServerSettings"
    ADD CONSTRAINT "webServerSettings_instanceOwnerId_user_id_fk" FOREIGN KEY ("instanceOwnerId") REFERENCES public."user"(id) ON DELETE SET NULL;

ALTER TABLE ONLY public."webServerSettings"
    ADD CONSTRAINT "webServerSettings_pendingOwnerId_user_id_fk" FOREIGN KEY ("pendingOwnerId") REFERENCES public."user"(id) ON DELETE SET NULL;

ALTER TABLE ONLY public."webServerSettings"
    ADD CONSTRAINT "webServerSettings_vectorAgentOrganizationId_organization_id_fk" FOREIGN KEY ("vectorAgentOrganizationId") REFERENCES public.organization(id) ON DELETE SET NULL;

