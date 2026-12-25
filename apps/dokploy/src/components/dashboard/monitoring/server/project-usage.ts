import type { RouterOutputs } from "~/utils/api";

type Container = Pick<
	RouterOutputs["server"]["getAgentLatestContainers"]["containers"][number],
	"service" | "project" | "cpu" | "memUsed"
>;

export const listServiceOwners = (projects: RouterOutputs["project"]["all"]) =>
	projects.flatMap((project) =>
		project.environments.flatMap((environment) =>
			[
				...environment.applications,
				...environment.compose,
				...environment.libsql,
				...environment.mariadb,
				...environment.mongo,
				...environment.mysql,
				...environment.postgres,
				...environment.redis,
			].map((service) => ({
				projectId: project.projectId,
				projectName: project.name,
				environmentName: environment.name,
				serviceName: service.name,
				appName: service.appName,
			})),
		),
	);

export type ServiceOwner = ReturnType<typeof listServiceOwners>[number];

export const findOwner = (container: Container, owners: ServiceOwner[]) => {
	const previewParent = container.service?.match(/^preview-(.+)-[^-]+$/)?.[1];
	return (
		owners.find(
			(owner) =>
				container.service === owner.appName ||
				container.project === owner.appName,
		) ??
		owners.find(
			(owner) => !!container.service?.startsWith(`${owner.appName}_`),
		) ??
		owners.find((owner) => owner.appName === previewParent)
	);
};

export const sumByProject = (
	containers: Container[],
	owners: ServiceOwner[],
) => {
	const totals = new Map<
		string,
		{
			projectId: string;
			projectName: string;
			containers: number;
			cpu: number;
			memUsed: number;
		}
	>();
	for (const container of containers) {
		const owner = findOwner(container, owners);
		if (!owner) continue;
		const total = totals.get(owner.projectId) ?? {
			projectId: owner.projectId,
			projectName: owner.projectName,
			containers: 0,
			cpu: 0,
			memUsed: 0,
		};
		total.containers += 1;
		total.cpu += container.cpu;
		total.memUsed += container.memUsed;
		totals.set(owner.projectId, total);
	}
	return [...totals.values()].sort((a, b) => b.memUsed - a.memUsed);
};
