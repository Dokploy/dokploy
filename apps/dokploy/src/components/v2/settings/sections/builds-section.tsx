import { BuildsConcurrency } from "~/components/dashboard/settings/servers/actions/builds-concurrency";
import { AlertBlock } from "~/components/shared/alert-block";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { api } from "~/utils/api";

export function BuildsSection() {
	const { data: servers } = api.server.all.useQuery();

	return (
		<Card className="bg-sidebar p-1.5 sm:p-2.5">
			<div className="bg-background shadow-md">
				<CardHeader>
					<CardTitle className="text-xl">Concurrent Builds</CardTitle>
					<CardDescription>
						Configure how many deployments can build at the same time on each
						server. Builds of the same service are always serialized.
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-6">
					<AlertBlock type="warning">
						Running multiple builds at once increases CPU, memory and disk usage
						on each server. Each concurrent build runs its own builder and image
						build, so set this based on the resources the machine can handle —
						too high a value can exhaust memory and make deployments fail.
					</AlertBlock>
					<div className="flex flex-col gap-2">
						<p className="text-sm font-medium text-muted-foreground">
							Dokploy Server
						</p>
						<BuildsConcurrency />
					</div>
					<div className="flex flex-col gap-2">
						<p className="text-sm font-medium text-muted-foreground">
							Remote Servers
						</p>
						{servers && servers.length > 0 ? (
							<div className="flex flex-col gap-3">
								{servers.map((server) => (
									<BuildsConcurrency
										key={server.serverId}
										serverId={server.serverId}
										label={server.name}
									/>
								))}
							</div>
						) : (
							<p className="border border-dashed p-4 text-center text-sm text-muted-foreground rounded-lg">
								No remote servers added yet.
							</p>
						)}
					</div>
				</CardContent>
			</div>
		</Card>
	);
}
