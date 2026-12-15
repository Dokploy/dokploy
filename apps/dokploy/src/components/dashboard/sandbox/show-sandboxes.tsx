import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { Box, Trash2 } from "lucide-react";
import { toast } from "sonner";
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
import { SandboxStatusBadge } from "./sandbox-status-badge";

export const formatExpiresIn = (expiresAt: Date | null, status: string) => {
	if (status !== "running" || !expiresAt) return "—";
	if (expiresAt.getTime() <= Date.now()) return "expired";
	return formatDistanceToNow(expiresAt, { addSuffix: true });
};

interface Props {
	serverId?: string;
}

export const ShowSandboxes = ({ serverId }: Props) => {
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
							<Link
								to="/dashboard/sandboxes/$sandboxId"
								params={{ sandboxId: sandbox.sandboxId }}
								className="truncate hover:underline"
							>
								{sandbox.name}
							</Link>
							<span className="shrink-0 text-xs font-normal text-v2-muted">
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
						sandbox.status === "running" && permissions?.sandbox.create ? (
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
									className="text-v2-muted hover:text-red-500"
									aria-label="Kill sandbox"
								>
									<Trash2 className="size-3.5" />
								</Button>
							</DialogAction>
						) : null
					}
				/>
			))}
		</RowList>
	);
};
