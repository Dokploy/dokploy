import { redirect } from "@tanstack/react-router";
import type { RouterContext } from "~/router";
import type { RouterOutputs } from "~/utils/api";

// Route-level guards import this module, so it must stay free of component imports:
// anything imported here lands in the eagerly loaded route config.

export const LOCAL_SERVER = "local";

export const INFRA_SECTIONS = [
	"monitoring",
	"docker",
	"networks",
	"traefik",
	"security",
	"schedules",
	"requests",
	"sandboxes",
] as const;

export type InfraSection = (typeof INFRA_SECTIONS)[number];

export const SECTION_PATHS = {
	monitoring: "/infrastructure/$serverId/monitoring",
	docker: "/infrastructure/$serverId/docker",
	networks: "/infrastructure/$serverId/networks",
	traefik: "/infrastructure/$serverId/traefik",
	security: "/infrastructure/$serverId/security",
	schedules: "/infrastructure/$serverId/schedules",
	requests: "/infrastructure/$serverId/requests",
	sandboxes: "/infrastructure/$serverId/sandboxes",
} as const satisfies Record<InfraSection, string>;

export const SECTION_LABELS: Record<InfraSection, string> = {
	monitoring: "Monitoring",
	docker: "Docker",
	networks: "Networks",
	traefik: "Traefik",
	security: "Security",
	schedules: "Schedules",
	requests: "Requests",
	sandboxes: "Sandboxes",
};

export type InfraServer = {
	serverId: string;
	name: string;
	ipAddress: string;
	serverType: "deploy" | "build";
};

type Permissions = RouterOutputs["user"]["getPermissions"];

export const toServerId = (param: string) =>
	param === LOCAL_SERVER ? undefined : param;

// withSSHKey and buildServers drop serverType for roles without server.read, so
// the type comes from which list a server was returned in.
export const mergeServers = (
	deploy: { serverId: string; name: string; ipAddress: string }[] = [],
	build: { serverId: string; name: string; ipAddress: string }[] = [],
): InfraServer[] => [
	...deploy.map(({ serverId, name, ipAddress }) => ({
		serverId,
		name,
		ipAddress,
		serverType: "deploy" as const,
	})),
	...build.map(({ serverId, name, ipAddress }) => ({
		serverId,
		name,
		ipAddress,
		serverType: "build" as const,
	})),
];

export const visibleSections = ({
	permissions,
	role,
	isCloud,
	server,
}: {
	permissions?: Permissions;
	role?: string;
	isCloud?: boolean;
	server?: InfraServer;
}): InfraSection[] => {
	const isLocal = !server;
	const isBuild = server?.serverType === "build";
	const canReadDocker = !!permissions?.docker.read;
	const visible: Record<InfraSection, boolean> = {
		// Server-wide metrics also require docker.read (checkAgentMetricsAccess).
		monitoring: !isBuild && !!permissions?.monitoring.read && canReadDocker,
		docker: canReadDocker,
		networks: !isBuild && canReadDocker,
		traefik: !isBuild && !!permissions?.traefikFiles.read,
		security: !isLocal && !!permissions?.server.read,
		// Host-level schedules are owner/admin only on the server (schedule.list).
		schedules:
			!isBuild &&
			!!permissions?.schedule.read &&
			(role === "owner" || role === "admin"),
		requests: isLocal && !isCloud && canReadDocker,
		sandboxes: !isBuild && !!permissions?.sandbox.read,
	};
	return INFRA_SECTIONS.filter((section) => visible[section]);
};

export const loadInfrastructure = async (
	trpc: RouterContext["trpc"],
	serverParam: string,
) => {
	const [isCloud, permissions, user, deploy, build] = await Promise.all([
		trpc.settings.isCloud.ensureData(),
		trpc.user.getPermissions.ensureData(),
		trpc.user.get.ensureData(),
		trpc.server.withSSHKey.ensureData(),
		trpc.server.buildServers.ensureData(),
	]);
	const servers = mergeServers(deploy, build);
	const serverId = toServerId(serverParam);
	const server = servers.find((s) => s.serverId === serverId);
	// Cloud has no local Dokploy server.
	const found = serverId ? !!server : !isCloud;
	return {
		isCloud,
		servers,
		server,
		found,
		sections: visibleSections({
			permissions,
			role: user?.role,
			isCloud,
			server,
		}),
	};
};

export const guardSection = async (
	trpc: RouterContext["trpc"],
	serverParam: string,
	section: InfraSection,
) => {
	const { sections } = await loadInfrastructure(trpc, serverParam);
	if (!sections.includes(section)) {
		throw redirect({
			to: "/infrastructure/$serverId",
			params: { serverId: serverParam },
			replace: true,
		});
	}
};
