import type { RouterOutputs } from "~/utils/api";

export type Project = RouterOutputs["project"]["all"][number];
export type Deployment = RouterOutputs["deployment"]["allCentralized"][number];
export type ServiceStatus = "idle" | "running" | "done" | "error";

export const HEALTH_LABEL: Record<ServiceStatus, string> = {
	error: "Failed",
	running: "Deploying",
	done: "Healthy",
	idle: "Idle",
};

export const getProjectServices = (project: Project) =>
	project.environments.flatMap((env) => {
		const databases = [
			...env.postgres,
			...env.mysql,
			...env.mariadb,
			...env.mongo,
			...env.redis,
			...env.libsql,
		];
		return [
			...env.applications.map((app) => ({
				name: app.name,
				status: app.applicationStatus,
			})),
			...env.compose.map((compose) => ({
				name: compose.name,
				status: compose.composeStatus,
			})),
			// Owners and admins get databases without a status from project.all.
			...databases.map((db) => ({
				name: db.name,
				status: "applicationStatus" in db ? db.applicationStatus : "idle",
			})),
		] satisfies { name: string; status: ServiceStatus }[];
	});

export const getHealth = (services: { status: ServiceStatus }[]) =>
	(["error", "running", "done"] as const).find((status) =>
		services.some((service) => service.status === status),
	) ?? "idle";

export const getDeploymentService = (deployment: Deployment) => {
	const service = deployment.application ?? deployment.compose;
	if (!service?.environment?.project) return null;
	return {
		name: service.name,
		environment: service.environment.name,
		projectId: service.environment.project.projectId,
		projectName: service.environment.project.name,
	};
};
