import { createFileRoute, redirect } from "@tanstack/react-router";

// Links in emails, notifications and bookmarks still point at the old /dashboard/* pages.
export const Route = createFileRoute("/dashboard/$")({
	beforeLoad: ({ params, search }) => {
		const parts = (params._splat ?? "").split("/").filter(Boolean);
		const tab =
			typeof (search as { tab?: unknown }).tab === "string"
				? (search as { tab: string }).tab
				: undefined;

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
			if (parts[1] === "servers" || parts[1] === "server") {
				throw redirect({ to: "/infrastructure/{-$serverId}" });
			}
			throw redirect({
				to: "/settings/$section",
				params: { section: parts[1] === "users" ? "users" : parts[1] },
			});
		}
		if (parts[0] === "deployments" || parts[0] === "overview") {
			throw redirect({ to: "/deployments" });
		}
		if (
			[
				"docker",
				"swarm",
				"monitoring",
				"traefik",
				"requests",
				"schedules",
			].includes(parts[0] ?? "")
		) {
			throw redirect({ to: "/infrastructure/{-$serverId}" });
		}
		throw redirect({ to: "/projects" });
	},
});
