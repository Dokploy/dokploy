import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShowTraefikSystem } from "~/components/dashboard/file-system/show-traefik-system";
import { ServerFilter } from "~/components/shared/server-filter";

export const Route = createFileRoute("/dashboard/traefik")({
	validateSearch: (search: Record<string, unknown>): { serverId?: string } => ({
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
	}),
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.traefikFiles.read) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.project.all.prefetch();
	},
	component: Dashboard,
});

function Dashboard() {
	return (
		<ServerFilter>
			{(serverId) => <ShowTraefikSystem serverId={serverId} />}
		</ServerFilter>
	);
}
