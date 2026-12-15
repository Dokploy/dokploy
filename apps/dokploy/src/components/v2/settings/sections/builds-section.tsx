import { BuildsConcurrency } from "~/components/dashboard/settings/servers/actions/builds-concurrency";
import { AlertBlock } from "~/components/shared/alert-block";
import { ListLoader, ListTable } from "~/components/shared/list-states";
import { api } from "~/utils/api";

export function BuildsSection() {
	const { data: servers, isPending } = api.server.all.useQuery();

	return (
		<div className="flex flex-col gap-4">
			<AlertBlock type="warning">
				Each build runs its own builder and uses CPU, memory and disk. Raise
				this only if the server can handle it.
			</AlertBlock>
			{isPending ? (
				<ListLoader rows={2} />
			) : (
				<ListTable columns={["Server", "Address", "Concurrent builds"]}>
					<BuildsConcurrency asRow />
					{servers?.map((server) => (
						<BuildsConcurrency
							key={server.serverId}
							serverId={server.serverId}
							label={server.name}
							asRow
						/>
					))}
				</ListTable>
			)}
			<p className="text-[13px] text-muted-foreground">
				Builds of the same service always run one at a time.
			</p>
		</div>
	);
}
