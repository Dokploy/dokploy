import { Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { StackedPanel } from "~/components/dashboard/application/deployments/show-deployment";
import { DateTooltip } from "~/components/shared/date-tooltip";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { ExtendSandboxTimeout } from "./extend-sandbox-timeout";
import { SandboxConsole } from "./sandbox-console";
import { formatExpiresIn, SandboxStatusBadge } from "./sandbox-status-badge";

const Field = ({ label, value }: { label: string; value: ReactNode }) => (
	<div className="flex min-w-0 flex-col gap-0.5">
		<span className="app-label">{label}</span>
		<span className="truncate text-sm">{value}</span>
	</div>
);

interface Props {
	sandboxId: string;
	onClose: () => void;
}

export const SandboxPanel = ({ sandboxId, onClose }: Props) => {
	const utils = api.useUtils();
	const { data } = api.sandbox.one.useQuery(
		{ sandboxId },
		{ refetchInterval: 10_000 },
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { mutateAsync: kill, isPending: isKilling } =
		api.sandbox.kill.useMutation();
	const { mutateAsync: remove } = api.sandbox.remove.useMutation();
	const isRunning = data?.status === "running";
	const canManage = !!permissions?.sandbox.create;

	return (
		<StackedPanel
			title={data?.name ?? "Sandbox"}
			subtitle={data?.image}
			status={data && <SandboxStatusBadge status={data.status} />}
			meta={
				isRunning && data
					? `expires ${formatExpiresIn(data.expiresAt, data.status)}`
					: undefined
			}
			onClose={onClose}
		>
			<div className="flex min-h-0 flex-1 flex-col gap-4">
				<div className="flex flex-wrap items-center gap-2">
					<span className="font-mono text-xs text-muted-foreground">
						{sandboxId}
					</span>
					<div className="ml-auto flex items-center gap-1.5">
						{isRunning && canManage && data && (
							<ExtendSandboxTimeout
								sandboxId={sandboxId}
								currentTimeoutMs={data.timeoutMs}
							/>
						)}
						{isRunning && canManage && (
							<DialogAction
								type="destructive"
								title="Kill sandbox"
								description="The container will be stopped and removed. Files inside it are lost."
								onClick={async () => {
									await kill({ sandboxId })
										.then(async () => {
											toast.success("Sandbox killed");
											await utils.sandbox.one.invalidate({ sandboxId });
											await utils.sandbox.list.invalidate();
										})
										.catch(() => toast.error("Error killing the sandbox"));
								}}
							>
								<Button
									variant="outline"
									size="xs"
									className="text-destructive"
									isLoading={isKilling}
								>
									<X />
									Kill
								</Button>
							</DialogAction>
						)}
						{permissions?.sandbox.delete && (
							<DialogAction
								type="destructive"
								title="Delete sandbox"
								description="Removes the sandbox record and its container if still running."
								onClick={async () => {
									await remove({ sandboxId })
										.then(async () => {
											toast.success("Sandbox deleted");
											await utils.sandbox.list.invalidate();
											onClose();
										})
										.catch(() => toast.error("Error deleting the sandbox"));
								}}
							>
								<Button
									variant="ghost"
									size="icon-sm"
									className="text-muted-foreground hover:text-destructive"
									aria-label="Delete sandbox"
								>
									<Trash2 className="size-3.5" />
								</Button>
							</DialogAction>
						)}
					</div>
				</div>

				<div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border border-border px-4 py-3 sm:grid-cols-4">
					<Field
						label="Server"
						value={data?.server?.name ?? "Dokploy Server"}
					/>
					<Field
						label="Resources"
						value={data ? `${data.cpu} vCPU · ${data.memoryMb} MB` : "—"}
					/>
					<Field label="Network" value={data?.networkMode ?? "—"} />
					<Field label="Runtime" value={data?.runtime ?? "default"} />
					<Field
						label="Workdir"
						value={<span className="font-mono text-xs">{data?.workdir}</span>}
					/>
					<Field
						label="Timeout"
						value={`${Math.round((data?.timeoutMs ?? 0) / 60_000)} min idle`}
					/>
					<Field
						label="Hard limit"
						value={
							data ? <DateTooltip date={data.deadlineAt.toISOString()} /> : "—"
						}
					/>
					<Field
						label="Created"
						value={data ? <DateTooltip date={data.createdAt} /> : "—"}
					/>
				</div>

				{canManage && (
					<SandboxConsole
						sandboxId={sandboxId}
						enabled={isRunning}
						workdir={data?.workdir ?? "/"}
					/>
				)}
			</div>
		</StackedPanel>
	);
};
