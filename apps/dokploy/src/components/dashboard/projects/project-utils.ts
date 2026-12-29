import type { ServiceType } from "@dokploy/server/db/schema";
import type { RouterOutputs } from "~/utils/api";

export type Project = RouterOutputs["project"]["all"][number];

export interface ProjectServiceSummary {
	id: string;
	name: string;
	type: ServiceType;
	status: string | null;
	environmentId: string;
	environmentName: string;
}

export interface ProjectDeploymentSummary {
	done: number;
	running: number;
	error: number;
	idle: number;
	primaryStatus: "done" | "running" | "error" | "idle";
	label: string;
}

export interface EnrichedProjectRow {
	project: Project;
	services: ProjectServiceSummary[];
	serviceCount: number;
	deployments: ProjectDeploymentSummary;
}

export const extractProjectServices = (
	project: Project,
): ProjectServiceSummary[] => {
	const services: ProjectServiceSummary[] = [];

	for (const env of project.environments) {
		for (const s of env.applications) {
			services.push({
				id: s.applicationId,
				name: s.name,
				type: "application",
				status: s.applicationStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
		for (const s of env.compose) {
			services.push({
				id: s.composeId,
				name: s.name,
				type: "compose",
				status: s.composeStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
		for (const s of env.postgres) {
			services.push({
				id: s.postgresId,
				name: s.name,
				type: "postgres",
				status: s.applicationStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
		for (const s of env.mysql) {
			services.push({
				id: s.mysqlId,
				name: s.name,
				type: "mysql",
				status: s.applicationStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
		for (const s of env.mariadb) {
			services.push({
				id: s.mariadbId,
				name: s.name,
				type: "mariadb",
				status: s.applicationStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
		for (const s of env.mongo) {
			services.push({
				id: s.mongoId,
				name: s.name,
				type: "mongo",
				status: s.applicationStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
		for (const s of env.redis) {
			services.push({
				id: s.redisId,
				name: s.name,
				type: "redis",
				status: s.applicationStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
		for (const s of env.libsql) {
			services.push({
				id: s.libsqlId,
				name: s.name,
				type: "libsql",
				status: s.applicationStatus ?? null,
				environmentId: env.environmentId,
				environmentName: env.name,
			});
		}
	}

	return services;
};

export const summarizeDeployments = (
	services: ProjectServiceSummary[],
): ProjectDeploymentSummary => {
	let done = 0;
	let running = 0;
	let error = 0;
	let idle = 0;

	for (const service of services) {
		if (service.status === "done") done++;
		else if (service.status === "running") running++;
		else if (service.status === "error") error++;
		else idle++;
	}

	let primaryStatus: ProjectDeploymentSummary["primaryStatus"] = "idle";
	if (error > 0) primaryStatus = "error";
	else if (running > 0) primaryStatus = "running";
	else if (done > 0) primaryStatus = "done";

	const parts: string[] = [];
	if (done > 0) parts.push(`${done} completed`);
	if (running > 0) parts.push(`${running} deploying`);
	if (error > 0) parts.push(`${error} failed`);
	if (idle > 0) parts.push(`${idle} idle`);

	return {
		done,
		running,
		error,
		idle,
		primaryStatus,
		label: services.length === 0 ? "No services" : parts.join(" · "),
	};
};

export const scoreProjectMatch = (
	row: EnrichedProjectRow,
	term: string,
): { score: number; matchedServices: ProjectServiceSummary[] } => {
	if (!term) {
		return { score: 1, matchedServices: [] };
	}

	const name = row.project.name.toLowerCase();
	const description = (row.project.description ?? "").toLowerCase();
	const matchedServices = row.services.filter(
		(service) =>
			service.name.toLowerCase().includes(term) ||
			service.type.toLowerCase().includes(term) ||
			service.environmentName.toLowerCase().includes(term),
	);
	const envMatches = row.project.environments.some((env) =>
		env.name.toLowerCase().includes(term),
	);
	const tagMatches = row.project.projectTags.some((pt) =>
		pt.tag.name.toLowerCase().includes(term),
	);

	let score = 0;
	if (name === term) score = 1000;
	else if (name.startsWith(term)) score = 700;
	else if (name.includes(term)) score = 500;
	else if (
		matchedServices.some((service) => service.name.toLowerCase() === term)
	)
		score = 450;
	else if (matchedServices.length > 0) score = 350;
	else if (envMatches) score = 300;
	else if (tagMatches) score = 250;
	else if (description.includes(term)) score = 150;

	return { score, matchedServices };
};

export const middleTruncate = (value: string, maxLength = 34) => {
	if (value.length <= maxLength) return value;
	const keep = Math.floor((maxLength - 1) / 2);
	return `${value.slice(0, keep)}…${value.slice(value.length - keep)}`;
};

export const SERVICE_TYPE_LABEL: Record<ServiceType, string> = {
	application: "Application",
	compose: "Compose",
	postgres: "PostgreSQL",
	mysql: "MySQL",
	mariadb: "MariaDB",
	mongo: "MongoDB",
	redis: "Redis",
	libsql: "libSQL",
};

export const deploymentStatusLabel = (status?: string | null) => {
	if (status === "done") return "Completed";
	if (status === "running") return "Deploying";
	if (status === "error") return "Failed";
	if (status === "cancelled") return "Cancelled";
	return "Idle";
};
