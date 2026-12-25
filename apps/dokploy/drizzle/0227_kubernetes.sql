CREATE TABLE "kubernetes" (
	"kubernetesId" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"appName" text NOT NULL,
	"description" text,
	"icon" text,
	"env" text,
	"buildArgs" text,
	"buildSecrets" text,
	"createEnvFile" boolean DEFAULT true NOT NULL,
	"replicas" integer DEFAULT 1 NOT NULL,
	"command" text,
	"args" text[],
	"memoryReservation" text,
	"memoryLimit" text,
	"cpuReservation" text,
	"cpuLimit" text,
	"applicationStatus" "applicationStatus" DEFAULT 'idle' NOT NULL,
	"refreshToken" text,
	"autoDeploy" boolean DEFAULT true NOT NULL,
	"triggerType" "triggerType" DEFAULT 'push',
	"watchPaths" text[],
	"sourceType" "sourceType" DEFAULT 'github' NOT NULL,
	"enableSubmodules" boolean DEFAULT false NOT NULL,
	"repository" text,
	"owner" text,
	"branch" text,
	"buildPath" text DEFAULT '/',
	"githubId" text,
	"gitlabProjectId" integer,
	"gitlabRepository" text,
	"gitlabOwner" text,
	"gitlabBranch" text,
	"gitlabBuildPath" text DEFAULT '/',
	"gitlabPathNamespace" text,
	"gitlabId" text,
	"giteaRepository" text,
	"giteaOwner" text,
	"giteaBranch" text,
	"giteaBuildPath" text DEFAULT '/',
	"giteaId" text,
	"bitbucketRepository" text,
	"bitbucketRepositorySlug" text,
	"bitbucketOwner" text,
	"bitbucketBranch" text,
	"bitbucketBuildPath" text DEFAULT '/',
	"bitbucketId" text,
	"azureDevopsProject" text,
	"azureDevopsRepository" text,
	"azureDevopsBranch" text,
	"azureDevopsBuildPath" text DEFAULT '/',
	"azureDevopsId" text,
	"customGitUrl" text,
	"customGitBranch" text,
	"customGitBuildPath" text,
	"customGitSSHKeyId" text,
	"dockerImage" text,
	"username" text,
	"password" text,
	"registryUrl" text,
	"buildType" "buildType" DEFAULT 'nixpacks' NOT NULL,
	"dockerfile" text DEFAULT 'Dockerfile',
	"dockerContextPath" text,
	"dockerBuildStage" text,
	"railpackVersion" text DEFAULT '0.15.4',
	"herokuVersion" text DEFAULT '24',
	"publishDirectory" text,
	"isStaticSpa" boolean,
	"cleanCache" boolean DEFAULT false,
	"registryId" text,
	"serverId" text,
	"kubernetesClusterId" text NOT NULL,
	"environmentId" text NOT NULL,
	"assignedTo" text,
	"createdAt" text NOT NULL,
	CONSTRAINT "kubernetes_appName_unique" UNIQUE("appName")
);
--> statement-breakpoint
CREATE TABLE "kubernetes_cluster" (
	"kubernetesClusterId" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"apiServer" text NOT NULL,
	"caData" text NOT NULL,
	"namespace" text NOT NULL,
	"ingressClass" text,
	"clusterIssuer" text,
	"token" text NOT NULL,
	"organizationId" text NOT NULL,
	"createdAt" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kubernetes_domain" (
	"kubernetesDomainId" text PRIMARY KEY NOT NULL,
	"host" text NOT NULL,
	"path" text DEFAULT '/' NOT NULL,
	"port" integer NOT NULL,
	"https" boolean DEFAULT false NOT NULL,
	"kubernetesId" text NOT NULL,
	"createdAt" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deployment" ADD COLUMN "kubernetesId" text;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_githubId_github_githubId_fk" FOREIGN KEY ("githubId") REFERENCES "public"."github"("githubId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_gitlabId_gitlab_gitlabId_fk" FOREIGN KEY ("gitlabId") REFERENCES "public"."gitlab"("gitlabId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_giteaId_gitea_giteaId_fk" FOREIGN KEY ("giteaId") REFERENCES "public"."gitea"("giteaId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_bitbucketId_bitbucket_bitbucketId_fk" FOREIGN KEY ("bitbucketId") REFERENCES "public"."bitbucket"("bitbucketId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_azureDevopsId_azure_devops_azureDevopsId_fk" FOREIGN KEY ("azureDevopsId") REFERENCES "public"."azure_devops"("azureDevopsId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_customGitSSHKeyId_ssh-key_sshKeyId_fk" FOREIGN KEY ("customGitSSHKeyId") REFERENCES "public"."ssh-key"("sshKeyId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_registryId_registry_registryId_fk" FOREIGN KEY ("registryId") REFERENCES "public"."registry"("registryId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_serverId_server_serverId_fk" FOREIGN KEY ("serverId") REFERENCES "public"."server"("serverId") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_kubernetesClusterId_kubernetes_cluster_kubernetesClusterId_fk" FOREIGN KEY ("kubernetesClusterId") REFERENCES "public"."kubernetes_cluster"("kubernetesClusterId") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes" ADD CONSTRAINT "kubernetes_environmentId_environment_environmentId_fk" FOREIGN KEY ("environmentId") REFERENCES "public"."environment"("environmentId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes_cluster" ADD CONSTRAINT "kubernetes_cluster_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kubernetes_domain" ADD CONSTRAINT "kubernetes_domain_kubernetesId_kubernetes_kubernetesId_fk" FOREIGN KEY ("kubernetesId") REFERENCES "public"."kubernetes"("kubernetesId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deployment" ADD CONSTRAINT "deployment_kubernetesId_kubernetes_kubernetesId_fk" FOREIGN KEY ("kubernetesId") REFERENCES "public"."kubernetes"("kubernetesId") ON DELETE cascade ON UPDATE no action;