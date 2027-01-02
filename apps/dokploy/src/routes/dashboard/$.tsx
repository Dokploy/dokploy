import { createFileRoute, redirect } from "@tanstack/react-router";
import {
	type InfraSection,
	LOCAL_SERVER,
	SECTION_PATHS,
} from "~/components/dashboard/infrastructure/sections";

const LEGACY_INFRA_PAGES: Record<string, InfraSection> = {
	docker: "docker",
	swarm: "docker",
	networks: "networks",
	monitoring: "monitoring",
	traefik: "traefik",
	requests: "requests",
	schedules: "schedules",
	sandboxes: "sandboxes",
};

const asString = (value: unknown) =>
	typeof value === "string" ? value : undefined;

// Links in emails, notifications and bookmarks still point at the old /dashboard/* pages.
export const Route = createFileRoute("/dashboard/$")({
	beforeLoad: ({ params, search }) => {
		const parts = (params._splat ?? "").split("/").filter(Boolean);
		const { tab: rawTab, serverId: rawServerId } = search as Record<
			string,
			unknown
		>;
		const tab = asString(rawTab);
		const serverId = asString(rawServerId);

		if (parts[0] === "project" && parts[1]) {
			throw redirect({
				to: "/project/$projectId",
				params: { projectId: parts[1] },
				search: {
					environmentId: parts[2] === "environment" ? parts[3] : undefined,
					service: parts[4] === "services" ? parts[6] : undefined,
					tab,
				},
			});
		}
		if (parts[0] === "settings" && parts[1]) {
			if (parts[1] === "server") {
				throw redirect({
					to: "/infrastructure/$serverId",
					params: { serverId: LOCAL_SERVER },
				});
			}
			if (parts[1] === "servers") {
				throw redirect({ to: "/infrastructure" });
			}
			throw redirect({
				to: "/settings/$section",
				params: { section: parts[1] === "users" ? "users" : parts[1] },
			});
		}
		if (parts[0] === "overview") {
			throw redirect({ to: "/services" });
		}
		if (parts[0] === "deployments") {
			throw redirect({ to: "/services", search: { view: "deployments" } });
		}
		const section =
			parts[0] === "docker" && tab === "networks"
				? "networks"
				: LEGACY_INFRA_PAGES[parts[0] ?? ""];
		if (section) {
			throw redirect({
				to: SECTION_PATHS[section],
				params: { serverId: serverId ?? LOCAL_SERVER },
			});
		}
		throw redirect({
			to: parts[0] === "projects" ? "/projects" : "/home",
		});
	},
});
