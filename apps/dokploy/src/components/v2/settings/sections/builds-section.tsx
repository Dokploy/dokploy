import { BuildsConcurrency } from "~/components/dashboard/settings/servers/actions/builds-concurrency";
import { AlertBlock } from "~/components/shared/alert-block";
import { api } from "~/utils/api";

export function BuildsSection() {
	const { data: servers } = api.server.all.useQuery();

	return (
		<div className="flex flex-col gap-9">
			<AlertBlock type="warning">
				Running multiple builds at once increases CPU, memory and disk usage on
				each server. Each concurrent build runs its own builder and image build,
				so set this based on the resources the machine can handle — too high a
				value can exhaust memory and make deployments fail.
			</AlertBlock>
			<section className="flex flex-col gap-3.5">
				<div className="flex flex-col gap-1">
					<h2 className="text-base font-semibold">Dokploy Server</h2>
					<p className="text-[13px] text-v2-muted">
						Builds that run on the machine hosting Dokploy.
					</p>
				</div>
				<BuildsConcurrency />
			</section>
			<section className="flex flex-col gap-3.5">
				<div className="flex flex-col gap-1">
					<h2 className="text-base font-semibold">Remote Servers</h2>
					<p className="text-[13px] text-v2-muted">
						Builds of the same service are always serialized.
					</p>
				</div>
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
					<p className="border border-dashed border-v2-border p-4 text-center text-sm text-v2-muted">
						No remote servers added yet.
					</p>
				)}
			</section>
		</div>
	);
}
