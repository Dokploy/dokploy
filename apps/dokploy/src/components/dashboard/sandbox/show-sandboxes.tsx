import { Box, Terminal, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ServerConnectionGate } from "~/components/dashboard/infrastructure/server-connection-gate";
import { DateTooltip } from "~/components/shared/date-tooltip";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { AddSandbox } from "./add-sandbox";
import { SandboxPanel } from "./sandbox-panel";
import { formatExpiresIn, SandboxStatusBadge } from "./sandbox-status-badge";

interface Props {
	serverId?: string;
}

export const SandboxesSection = ({ serverId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [openId, setOpenId] = useState<string | null>(null);

	return (
		<section className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-3">
				<p className="text-xs text-muted-foreground">
					Ephemeral containers for agents and automations.
				</p>
				{permissions?.sandbox.create && (
					<AddSandbox serverId={serverId} onCreated={setOpenId} />
				)}
			</div>
			<ServerConnectionGate serverId={serverId}>
				<ShowSandboxes serverId={serverId} onOpen={setOpenId} />
			</ServerConnectionGate>
			{openId && (
				<SandboxPanel
					key={openId}
					sandboxId={openId}
					onClose={() => setOpenId(null)}
				/>
			)}
		</section>
	);
};

const ShowSandboxes = ({
	serverId,
	onOpen,
}: Props & { onOpen: (sandboxId: string) => void }) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: sandboxes, isLoading } = api.sandbox.list.useQuery(
		{ serverId: serverId ?? null },
		{ refetchInterval: 10_000 },
	);
	const { mutateAsync: kill } = api.sandbox.kill.useMutation();

	if (isLoading) return <ListLoader rows={2} />;

	if (!sandboxes || sandboxes.length === 0) {
		return (
			<EmptyState
				icon={Box}
				title="No sandboxes yet"
				description="Create one here or through the API."
			/>
		);
	}

	return (
		<RowList>
			{sandboxes.map((sandbox) => (
				<Row
					key={sandbox.sandboxId}
					title={
						<>
							<button
								type="button"
								onClick={() => onOpen(sandbox.sandboxId)}
								className="truncate text-left after:absolute after:inset-0"
							>
								{sandbox.name}
							</button>
							<span className="shrink-0 text-xs font-normal text-muted-foreground">
								{sandbox.image}
							</span>
						</>
					}
					meta={
						<>
							{sandbox.cpu} vCPU · {sandbox.memoryMb} MB
							{sandbox.status === "running" &&
								` · expires ${formatExpiresIn(sandbox.expiresAt, sandbox.status)}`}
							{" · created "}
							<DateTooltip date={sandbox.createdAt} />
						</>
					}
					status={<SandboxStatusBadge status={sandbox.status} />}
					actions={
						<>
							<Button
								variant="ghost"
								size="icon-sm"
								className="text-muted-foreground"
								aria-label="Open console"
								onClick={() => onOpen(sandbox.sandboxId)}
							>
								<Terminal className="size-3.5" />
							</Button>
							{sandbox.status === "running" && permissions?.sandbox.create && (
								<DialogAction
									type="destructive"
									title="Kill sandbox"
									description={`The container for "${sandbox.name}" will be stopped and removed.`}
									onClick={async () => {
										await kill({ sandboxId: sandbox.sandboxId })
											.then(() => {
												toast.success("Sandbox killed");
												utils.sandbox.list.invalidate();
											})
											.catch(() => toast.error("Error killing the sandbox"));
									}}
								>
									<Button
										variant="ghost"
										size="icon-sm"
										className="text-muted-foreground hover:text-destructive"
										aria-label="Kill sandbox"
									>
										<Trash2 className="size-3.5" />
									</Button>
								</DialogAction>
							)}
						</>
					}
				/>
			))}
		</RowList>
	);
};
