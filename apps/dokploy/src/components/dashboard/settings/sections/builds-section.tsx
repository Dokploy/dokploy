import { BuildsConcurrency } from "~/components/dashboard/settings/servers/actions/builds-concurrency";
import { ListLoader, RowList } from "~/components/shared/list-states";
import { api } from "~/utils/api";

export function BuildsSection() {
	const { data: servers, isPending } = api.server.all.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();

	return (
		<div className="flex flex-col gap-3">
			<p className="m-0 text-xs text-muted-foreground">
				Concurrent builds per server. Builds of the same service always run one
				at a time.
			</p>
			{isPending ? (
				<ListLoader rows={2} />
			) : (
				<RowList>
					{!isCloud && <BuildsConcurrency />}
					{servers?.map((server) => (
						<BuildsConcurrency
							key={server.serverId}
							serverId={server.serverId}
							label={server.name}
						/>
					))}
				</RowList>
			)}
			<p className="m-0 text-xs text-yellow-600 dark:text-yellow-500">
				Each build runs its own builder. Raise this only if the server has CPU,
				memory and disk to spare.
			</p>
		</div>
	);
}
