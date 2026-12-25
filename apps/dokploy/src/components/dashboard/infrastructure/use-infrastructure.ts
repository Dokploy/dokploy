import { useLocation } from "@tanstack/react-router";
import { api } from "~/utils/api";
import {
	INFRA_SECTIONS,
	mergeServers,
	toServerId,
	visibleSections,
} from "./sections";

export const useActiveSection = () =>
	useLocation({
		select: (location) => {
			const last = location.pathname.split("/").filter(Boolean).at(-1);
			return INFRA_SECTIONS.find((section) => section === last);
		},
	});

export const useInfrastructure = (serverParam: string) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: user } = api.user.get.useQuery();
	const deploy = api.server.withSSHKey.useQuery();
	const build = api.server.buildServers.useQuery();

	const servers = mergeServers(deploy.data, build.data);
	const serverId = toServerId(serverParam);
	const server = servers.find((s) => s.serverId === serverId);
	return {
		isPending: deploy.isPending || build.isPending,
		servers,
		server,
		serverId,
		sections: visibleSections({
			permissions,
			role: user?.role,
			isCloud,
			server,
		}),
	};
};
