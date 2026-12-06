import { createFileRoute, redirect } from "@tanstack/react-router";
import { Box } from "lucide-react";
import { AddSandbox } from "~/components/dashboard/sandbox/add-sandbox";
import { ShowSandboxes } from "~/components/dashboard/sandbox/show-sandboxes";
import { ServerFilter } from "~/components/shared/server-filter";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { pageTitle } from "~/lib/head";
import { api } from "~/utils/api";

export const Route = createFileRoute("/dashboard/sandboxes/")({
	validateSearch: (search: Record<string, unknown>): { serverId?: string } => ({
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
	}),
	loader: async ({ context }) => {
		const sandboxes = await context.trpc.sandbox.list.fetch().catch(() => null);
		if (!sandboxes) {
			throw redirect({ to: "/" });
		}
	},
	head: ({ matches }) => pageTitle(matches, "Sandboxes"),
	component: SandboxesPage,
});

function SandboxesPage() {
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="pb-10">
			<ServerFilter>
				{(serverId) => (
					<Card className="bg-sidebar p-1.5 sm:p-2.5 rounded-xl w-full">
						<div className="rounded-xl bg-background shadow-md">
							<CardHeader className="flex flex-row flex-wrap justify-between items-center gap-4">
								<div className="flex flex-col gap-1">
									<CardTitle className="text-xl flex items-center gap-2">
										<Box className="size-6 text-muted-foreground" />
										Sandboxes
									</CardTitle>
									<CardDescription>
										Ephemeral containers for agents and automations.
									</CardDescription>
								</div>
								{permissions?.sandbox.create && (
									<AddSandbox serverId={serverId} />
								)}
							</CardHeader>
							<CardContent className="py-8 border-t px-3 sm:px-6">
								<ShowSandboxes serverId={serverId} />
							</CardContent>
						</div>
					</Card>
				)}
			</ServerFilter>
		</div>
	);
}
