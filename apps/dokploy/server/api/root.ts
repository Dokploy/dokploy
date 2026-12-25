import { createTRPCRouter } from "../api/trpc";
import { adminRouter } from "./routers/admin";
import { aiRouter } from "./routers/ai";
import { applicationRouter } from "./routers/application";
import { azureDevopsRouter } from "./routers/azure-devops";
import { backupRouter } from "./routers/backup";
import { bitbucketRouter } from "./routers/bitbucket";
import { certificateRouter } from "./routers/certificate";
import { clusterRouter } from "./routers/cluster";
import { composeRouter } from "./routers/compose";
import { deploymentRouter } from "./routers/deployment";
import { destinationRouter } from "./routers/destination";
import { dnsProviderRouter } from "./routers/dns-provider";
import { dockerRouter } from "./routers/docker";
import { dockerDiskUsageRouter } from "./routers/docker-disk-usage";
import { dockerImageRouter } from "./routers/docker-image";
import { dockerVolumeRouter } from "./routers/docker-volume";
import { domainRouter } from "./routers/domain";
import { environmentRouter } from "./routers/environment";
import { gitProviderRouter } from "./routers/git-provider";
import { giteaRouter } from "./routers/gitea";
import { githubRouter } from "./routers/github";
import { gitlabRouter } from "./routers/gitlab";
import { kubernetesRouter } from "./routers/kubernetes";
import { kubernetesClusterRouter } from "./routers/kubernetes-cluster";
import { libsqlRouter } from "./routers/libsql";
import { mariadbRouter } from "./routers/mariadb";
import { mcpRouter } from "./routers/mcp";
import { mongoRouter } from "./routers/mongo";
import { mountRouter } from "./routers/mount";
import { mysqlRouter } from "./routers/mysql";
import { networkRouter } from "./routers/network";
import { notificationRouter } from "./routers/notification";
import { organizationRouter } from "./routers/organization";
import { overviewRouter } from "./routers/overview";
import { ownershipTransferRouter } from "./routers/ownership-transfer";
import { patchRouter } from "./routers/patch";
import { portRouter } from "./routers/port";
import { postgresRouter } from "./routers/postgres";
import { previewDeploymentRouter } from "./routers/preview-deployment";
import { projectRouter } from "./routers/project";
import { projectExportImportRouter } from "./routers/project-export-import";
import { auditLogRouter } from "./routers/proprietary/audit-log";
import { cloudServerRouter } from "./routers/proprietary/cloud-server";
import { customRoleRouter } from "./routers/proprietary/custom-role";
import { forwardAuthRouter } from "./routers/proprietary/forward-auth";
import { licenseKeyRouter } from "./routers/proprietary/license-key";
import { resourceLimitProfileRouter } from "./routers/proprietary/resource-limit-profile";
import { scimRouter } from "./routers/proprietary/scim";
import { ssoRouter } from "./routers/proprietary/sso";
import { whitelabelingRouter } from "./routers/proprietary/whitelabeling";
import { redirectsRouter } from "./routers/redirects";
import { redisRouter } from "./routers/redis";
import { registryRouter } from "./routers/registry";
import { rollbackRouter } from "./routers/rollbacks";
import { sandboxRouter } from "./routers/sandbox";
import { scheduleRouter } from "./routers/schedule";
import { securityRouter } from "./routers/security";
import { sensitiveActionRouter } from "./routers/sensitive-action";
import { serverRouter } from "./routers/server";
import { serverSecurityRouter } from "./routers/server-security";
import { settingsRouter } from "./routers/settings";
import { sshRouter } from "./routers/ssh-key";
import { stripeRouter } from "./routers/stripe";
import { swarmRouter } from "./routers/swarm";
import { tagRouter } from "./routers/tag";
import { telemetryProviderRouter } from "./routers/telemetry-provider";
import { transferRouter } from "./routers/transfer";
import { userRouter } from "./routers/user";
import { vaultProviderRouter } from "./routers/vault-provider";
import { volumeBackupsRouter } from "./routers/volume-backups";
/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */

export const appRouter = createTRPCRouter({
	admin: adminRouter,
	application: applicationRouter,
	backup: backupRouter,
	bitbucket: bitbucketRouter,
	network: networkRouter,
	certificates: certificateRouter,
	cluster: clusterRouter,
	compose: composeRouter,
	deployment: deploymentRouter,
	destination: destinationRouter,
	dnsProvider: dnsProviderRouter,
	docker: dockerRouter,
	dockerDiskUsage: dockerDiskUsageRouter,
	dockerImage: dockerImageRouter,
	dockerVolume: dockerVolumeRouter,
	domain: domainRouter,
	gitea: giteaRouter,
	azureDevops: azureDevopsRouter,
	gitProvider: gitProviderRouter,
	github: githubRouter,
	gitlab: gitlabRouter,
	libsql: libsqlRouter,
	telemetryProvider: telemetryProviderRouter,
	mariadb: mariadbRouter,
	mcp: mcpRouter,
	mongo: mongoRouter,
	mounts: mountRouter,
	mysql: mysqlRouter,
	notification: notificationRouter,
	port: portRouter,
	postgres: postgresRouter,
	previewDeployment: previewDeploymentRouter,
	project: projectRouter,
	redirects: redirectsRouter,
	redis: redisRouter,
	registry: registryRouter,
	security: securityRouter,
	server: serverRouter,
	serverSecurity: serverSecurityRouter,
	settings: settingsRouter,
	sshKey: sshRouter,
	stripe: stripeRouter,
	swarm: swarmRouter,
	user: userRouter,
	kubernetes: kubernetesRouter,
	kubernetesCluster: kubernetesClusterRouter,
	vaultProvider: vaultProviderRouter,
	ai: aiRouter,
	organization: organizationRouter,
	ownershipTransfer: ownershipTransferRouter,
	sensitiveAction: sensitiveActionRouter,
	licenseKey: licenseKeyRouter,
	sso: ssoRouter,
	scim: scimRouter,
	forwardAuth: forwardAuthRouter,
	whitelabeling: whitelabelingRouter,
	resourceLimitProfile: resourceLimitProfileRouter,
	customRole: customRoleRouter,
	auditLog: auditLogRouter,
	schedule: scheduleRouter,
	rollback: rollbackRouter,
	volumeBackups: volumeBackupsRouter,
	environment: environmentRouter,
	tag: tagRouter,
	patch: patchRouter,
	overview: overviewRouter,
	transfer: transferRouter,
	sandbox: sandboxRouter,
	projectExportImport: projectExportImportRouter,
	cloudServer: cloudServerRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
