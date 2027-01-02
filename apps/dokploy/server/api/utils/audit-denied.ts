import {
	AUDIT_ACTIONS,
	AUDIT_RESOURCE_TYPES,
	type AuditAction,
	type AuditResourceType,
} from "@dokploy/server/db/schema";
import { type AuditCtx, audit } from "./audit";

const ROUTER_RESOURCE_TYPES: Record<string, AuditResourceType> = {
	postgres: "service",
	mysql: "service",
	mariadb: "service",
	mongo: "service",
	redis: "service",
	libsql: "service",
	transfer: "service",
	github: "gitProvider",
	gitlab: "gitProvider",
	gitea: "gitProvider",
	bitbucket: "gitProvider",
	azureDevops: "gitProvider",
	certificates: "certificate",
	redirects: "redirect",
	mounts: "mount",
	volumeBackups: "volumeBackup",
	serverSecurity: "server",
	dockerImage: "docker",
	dockerVolume: "docker",
	dockerDiskUsage: "docker",
	rollback: "deployment",
	stripe: "billing",
	projectExportImport: "project",
	ownershipTransfer: "organization",
};

const inferAction = (procedure: string): AuditAction => {
	if (/^(delete|remove|revoke|drop|clean|clear)/.test(procedure)) {
		return "delete";
	}
	if (/^(create|generate|add|register)/.test(procedure)) return "create";
	return AUDIT_ACTIONS.find((action) => action === procedure) ?? "update";
};

const describeProcedure = (path: string) => {
	const [router = "", procedure = ""] = path.split(".");
	return {
		action: inferAction(procedure),
		resourceType:
			ROUTER_RESOURCE_TYPES[router] ??
			AUDIT_RESOURCE_TYPES.find((type) => type === router) ??
			"settings",
	};
};

export const auditDeniedProcedure = (
	ctx: AuditCtx,
	path: string,
	reason: string,
) =>
	audit(
		{ ...ctx, auditPath: path },
		{
			...describeProcedure(path),
			status: "denied",
			resourceId: ctx.auditSnapshot?.id,
			metadata: { reason },
		},
	);
