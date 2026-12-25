import { VALID_BRANCH_REGEX } from "@dokploy/server/utils/git-branch-validation";
import { relations } from "drizzle-orm";
import { boolean, integer, pgTable, text } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { nanoid } from "nanoid";
import { z } from "zod";
import { domain } from "../validations/domain";
import { organization } from "./account";
import { azureDevops } from "./azure-devops";
import { bitbucket } from "./bitbucket";
import { deployments } from "./deployment";
import { environments } from "./environment";
import { gitea } from "./gitea";
import { github } from "./github";
import { gitlab } from "./gitlab";
import { registry } from "./registry";
import { server } from "./server";
import {
	applicationStatus,
	buildType,
	sourceType,
	triggerType,
} from "./shared";
import { sshKeys } from "./ssh-key";
import {
	BUILD_PATH_MESSAGE,
	BUILD_TOKEN_MESSAGE,
	BUILD_TOKEN_REGEX,
	encryptedText,
	generateAppName,
	isSafeBuildPath,
} from "./utils";

export const kubernetesCluster = pgTable("kubernetes_cluster", {
	kubernetesClusterId: text("kubernetesClusterId")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	name: text("name").notNull(),
	apiServer: text("apiServer").notNull(),
	caData: text("caData").notNull(),
	namespace: text("namespace").notNull(),
	ingressClass: text("ingressClass"),
	clusterIssuer: text("clusterIssuer"),
	token: encryptedText("token").notNull(),
	organizationId: text("organizationId")
		.notNull()
		.references(() => organization.id, { onDelete: "cascade" }),
	createdAt: text("createdAt")
		.notNull()
		.$defaultFn(() => new Date().toISOString()),
});

export const kubernetes = pgTable("kubernetes", {
	kubernetesId: text("kubernetesId")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	name: text("name").notNull(),
	appName: text("appName")
		.notNull()
		.$defaultFn(() => generateAppName("kubernetes"))
		.unique(),
	description: text("description"),
	icon: text("icon"),
	env: encryptedText("env"),
	buildArgs: encryptedText("buildArgs"),
	buildSecrets: encryptedText("buildSecrets"),
	createEnvFile: boolean("createEnvFile").notNull().default(true),
	replicas: integer("replicas").notNull().default(1),
	command: text("command"),
	args: text("args").array(),
	memoryReservation: text("memoryReservation"),
	memoryLimit: text("memoryLimit"),
	cpuReservation: text("cpuReservation"),
	cpuLimit: text("cpuLimit"),
	applicationStatus: applicationStatus("applicationStatus")
		.notNull()
		.default("idle"),
	refreshToken: text("refreshToken").$defaultFn(() => nanoid()),
	autoDeploy: boolean("autoDeploy").notNull().default(true),
	triggerType: triggerType("triggerType").default("push"),
	watchPaths: text("watchPaths").array(),
	sourceType: sourceType("sourceType").notNull().default("github"),
	enableSubmodules: boolean("enableSubmodules").notNull().default(false),
	// Github
	repository: text("repository"),
	owner: text("owner"),
	branch: text("branch"),
	buildPath: text("buildPath").default("/"),
	githubId: text("githubId").references(() => github.githubId, {
		onDelete: "set null",
	}),
	// Gitlab
	gitlabProjectId: integer("gitlabProjectId"),
	gitlabRepository: text("gitlabRepository"),
	gitlabOwner: text("gitlabOwner"),
	gitlabBranch: text("gitlabBranch"),
	gitlabBuildPath: text("gitlabBuildPath").default("/"),
	gitlabPathNamespace: text("gitlabPathNamespace"),
	gitlabId: text("gitlabId").references(() => gitlab.gitlabId, {
		onDelete: "set null",
	}),
	// Gitea
	giteaRepository: text("giteaRepository"),
	giteaOwner: text("giteaOwner"),
	giteaBranch: text("giteaBranch"),
	giteaBuildPath: text("giteaBuildPath").default("/"),
	giteaId: text("giteaId").references(() => gitea.giteaId, {
		onDelete: "set null",
	}),
	// Bitbucket
	bitbucketRepository: text("bitbucketRepository"),
	bitbucketRepositorySlug: text("bitbucketRepositorySlug"),
	bitbucketOwner: text("bitbucketOwner"),
	bitbucketBranch: text("bitbucketBranch"),
	bitbucketBuildPath: text("bitbucketBuildPath").default("/"),
	bitbucketId: text("bitbucketId").references(() => bitbucket.bitbucketId, {
		onDelete: "set null",
	}),
	// Azure DevOps
	azureDevopsProject: text("azureDevopsProject"),
	azureDevopsRepository: text("azureDevopsRepository"),
	azureDevopsBranch: text("azureDevopsBranch"),
	azureDevopsBuildPath: text("azureDevopsBuildPath").default("/"),
	azureDevopsId: text("azureDevopsId").references(
		() => azureDevops.azureDevopsId,
		{ onDelete: "set null" },
	),
	// Git
	customGitUrl: text("customGitUrl"),
	customGitBranch: text("customGitBranch"),
	customGitBuildPath: text("customGitBuildPath"),
	customGitSSHKeyId: text("customGitSSHKeyId").references(
		() => sshKeys.sshKeyId,
		{ onDelete: "set null" },
	),
	// Docker
	dockerImage: text("dockerImage"),
	username: text("username"),
	password: text("password"),
	registryUrl: text("registryUrl"),
	// Build
	buildType: buildType("buildType").notNull().default("nixpacks"),
	dockerfile: text("dockerfile").default("Dockerfile"),
	dockerContextPath: text("dockerContextPath"),
	dockerBuildStage: text("dockerBuildStage"),
	railpackVersion: text("railpackVersion").default("0.15.4"),
	herokuVersion: text("herokuVersion").default("24"),
	publishDirectory: text("publishDirectory"),
	isStaticSpa: boolean("isStaticSpa"),
	cleanCache: boolean("cleanCache").default(false),
	registryId: text("registryId").references(() => registry.registryId, {
		onDelete: "set null",
	}),
	serverId: text("serverId").references(() => server.serverId, {
		onDelete: "set null",
	}),
	kubernetesClusterId: text("kubernetesClusterId")
		.notNull()
		.references(() => kubernetesCluster.kubernetesClusterId),
	environmentId: text("environmentId")
		.notNull()
		.references(() => environments.environmentId, { onDelete: "cascade" }),
	assignedTo: text("assignedTo"),
	createdAt: text("createdAt")
		.notNull()
		.$defaultFn(() => new Date().toISOString()),
});

export const kubernetesDomain = pgTable("kubernetes_domain", {
	kubernetesDomainId: text("kubernetesDomainId")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	host: text("host").notNull(),
	path: text("path").notNull().default("/"),
	port: integer("port").notNull(),
	https: boolean("https").notNull().default(false),
	kubernetesId: text("kubernetesId")
		.notNull()
		.references(() => kubernetes.kubernetesId, { onDelete: "cascade" }),
	createdAt: text("createdAt")
		.notNull()
		.$defaultFn(() => new Date().toISOString()),
});

export const kubernetesDomainRelations = relations(
	kubernetesDomain,
	({ one }) => ({
		kubernetes: one(kubernetes, {
			fields: [kubernetesDomain.kubernetesId],
			references: [kubernetes.kubernetesId],
		}),
	}),
);

export const kubernetesRelations = relations(kubernetes, ({ one, many }) => ({
	environment: one(environments, {
		fields: [kubernetes.environmentId],
		references: [environments.environmentId],
	}),
	deployments: many(deployments),
	domains: many(kubernetesDomain),
	cluster: one(kubernetesCluster, {
		fields: [kubernetes.kubernetesClusterId],
		references: [kubernetesCluster.kubernetesClusterId],
	}),
	server: one(server, {
		fields: [kubernetes.serverId],
		references: [server.serverId],
	}),
	registry: one(registry, {
		fields: [kubernetes.registryId],
		references: [registry.registryId],
	}),
	github: one(github, {
		fields: [kubernetes.githubId],
		references: [github.githubId],
	}),
	gitlab: one(gitlab, {
		fields: [kubernetes.gitlabId],
		references: [gitlab.gitlabId],
	}),
	gitea: one(gitea, {
		fields: [kubernetes.giteaId],
		references: [gitea.giteaId],
	}),
	bitbucket: one(bitbucket, {
		fields: [kubernetes.bitbucketId],
		references: [bitbucket.bitbucketId],
	}),
	azureDevops: one(azureDevops, {
		fields: [kubernetes.azureDevopsId],
		references: [azureDevops.azureDevopsId],
	}),
}));

const buildPath = z
	.string()
	.refine(isSafeBuildPath, BUILD_PATH_MESSAGE)
	.nullable();
const buildToken = z
	.string()
	.regex(BUILD_TOKEN_REGEX, BUILD_TOKEN_MESSAGE)
	.nullable();
const branch = z
	.string()
	.min(1)
	.regex(VALID_BRANCH_REGEX, "Invalid branch name")
	.nullable();
const envText = z.string().nullable();

const createSchema = createInsertSchema(kubernetes, {
	name: z.string().min(1),
	appName: z
		.string()
		.min(1)
		.max(56)
		.regex(
			/^[a-z]([a-z0-9-]*[a-z0-9])?$/,
			"Start with a letter and use only lowercase letters, numbers and hyphens",
		)
		.optional(),
	icon: z
		.string()
		.max(2 * 1024 * 1024, "Icon must be less than 2MB")
		.nullable(),
	args: z.array(z.string()).nullable(),
	watchPaths: z.array(z.string()).nullable(),
	replicas: z.number().int().min(0),
	sourceType: z.enum(sourceType.enumValues).exclude(["drop"]),
	buildType: z.enum(buildType.enumValues),
	triggerType: z.enum(triggerType.enumValues).nullable(),
	env: envText,
	buildArgs: envText,
	buildSecrets: envText,
	branch,
	gitlabBranch: branch,
	giteaBranch: branch,
	bitbucketBranch: branch,
	azureDevopsBranch: branch,
	customGitBranch: branch,
	buildPath,
	gitlabBuildPath: buildPath,
	giteaBuildPath: buildPath,
	bitbucketBuildPath: buildPath,
	azureDevopsBuildPath: buildPath,
	customGitBuildPath: buildPath,
	dockerfile: buildPath,
	dockerContextPath: buildPath,
	publishDirectory: buildPath,
	dockerBuildStage: buildToken,
	railpackVersion: buildToken,
	herokuVersion: buildToken,
});

export const apiCreateKubernetes = createSchema.pick({
	name: true,
	appName: true,
	description: true,
	environmentId: true,
	kubernetesClusterId: true,
	serverId: true,
});

export const apiFindOneKubernetes = z.object({
	kubernetesId: z.string().min(1),
});

export const apiDeployKubernetes = apiFindOneKubernetes.extend({
	title: z.string().optional(),
	description: z.string().optional(),
});

export const apiUpdateKubernetes = createSchema
	.omit({
		appName: true,
		env: true,
		buildArgs: true,
		buildSecrets: true,
		createEnvFile: true,
		applicationStatus: true,
		refreshToken: true,
		kubernetesClusterId: true,
		environmentId: true,
		assignedTo: true,
		createdAt: true,
	})
	.partial()
	.extend(apiFindOneKubernetes.shape);

export const apiSaveKubernetesEnvironment = createSchema
	.pick({ env: true, buildArgs: true, buildSecrets: true, createEnvFile: true })
	.partial()
	.extend(apiFindOneKubernetes.shape);

export const apiSaveKubernetesDomain = z.object({
	kubernetesId: z.string().min(1),
	kubernetesDomainId: z.string().min(1).optional(),
	host: domain.shape.host.transform((host) => host.toLowerCase()),
	path: domain.shape.path.default("/"),
	port: z.number().int().min(1).max(65535),
	https: z.boolean().default(false),
});

export const apiFindKubernetesDomain = z.object({
	kubernetesId: z.string().min(1),
	kubernetesDomainId: z.string().min(1),
});

export const apiCreateKubernetesCluster = z.object({
	name: z.string().min(1),
	apiServer: z.url({ protocol: /^https$/ }),
	caData: z.string().min(1),
	namespace: z.string().min(1),
	token: z.string().min(1),
});

export const apiFindOneKubernetesCluster = z.object({
	kubernetesClusterId: z.string().min(1),
});

const resourceName = z
	.string()
	.max(253)
	.regex(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/, "Invalid name")
	.nullable();

export const apiUpdateKubernetesCluster = apiFindOneKubernetesCluster.extend({
	ingressClass: resourceName,
	clusterIssuer: resourceName,
});
