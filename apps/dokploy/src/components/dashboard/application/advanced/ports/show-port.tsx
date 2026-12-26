import { Network, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";
import { HandlePorts } from "./handle-ports";

interface Props {
	applicationId: string;
}

export const ShowPorts = ({ applicationId }: Props) => {
	const { data, refetch, isPending } = api.application.one.useQuery(
		{
			applicationId,
		},
		{ enabled: !!applicationId },
	);

	const { mutateAsync: deletePort, isPending: isRemoving } =
		api.port.delete.useMutation();

	const addButton = (
		<HandlePorts applicationId={applicationId}>Add port</HandlePorts>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Ports</CardTitle>
				{!!data?.ports.length && addButton}
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				{isPending ? (
					<ListLoader rows={2} />
				) : !data?.ports.length ? (
					<EmptyState
						icon={Network}
						title="No ports"
						description="Expose a container port directly on the server, outside of Traefik."
						action={addButton}
					/>
				) : (
					<div className="overflow-hidden rounded-lg border border-border">
						{data?.ports.map((port) => (
							<div
								key={port.portId}
								className="flex items-center gap-3 border-b border-border px-4 py-3 last:border-b-0"
							>
								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<span className="font-mono text-sm">
										{port.publishedPort} → {port.targetPort}
									</span>
									<span className="truncate text-xs text-muted-foreground">
										{port.protocol.toUpperCase()} ·{" "}
										{port.publishMode === "host" ? "Host" : "Ingress"}
									</span>
								</div>
								<div className="flex shrink-0 items-center gap-0.5">
									<HandlePorts
										applicationId={applicationId}
										portId={port.portId}
									/>
									<DialogAction
										title="Delete port"
										description={`Port ${port.publishedPort} will stop forwarding to ${port.targetPort}.`}
										type="destructive"
										onClick={async () => {
											await deletePort({
												portId: port.portId,
											})
												.then(() => {
													refetch();
													toast.success("Port deleted");
												})
												.catch(() => {
													toast.error("Error deleting port");
												});
										}}
									>
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground hover:text-destructive"
											aria-label="Delete port"
											isLoading={isRemoving}
										>
											<Trash2 className="size-3.5" />
										</Button>
									</DialogAction>
								</div>
							</div>
						))}
					</div>
				)}
			</CardContent>
		</Card>
	);
};
