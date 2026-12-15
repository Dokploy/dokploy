import copy from "copy-to-clipboard";
import { CopyIcon, Loader2, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { api } from "~/utils/api";

interface Props {
	serverId?: string;
	kind: "worker" | "manager";
	disabled?: boolean;
}

export const AddNode = ({ serverId, kind, disabled }: Props) => {
	const [open, setOpen] = useState(false);
	const worker = api.cluster.addWorker.useQuery(
		{ serverId },
		{ enabled: open && kind === "worker" },
	);
	const manager = api.cluster.addManager.useQuery(
		{ serverId },
		{ enabled: open && kind === "manager" },
	);
	const { data, isPending, error } = kind === "worker" ? worker : manager;
	const installCommand = `curl https://get.docker.com | sh -s -- --version ${data?.version}`;

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button size="xs" variant="outline" disabled={disabled}>
					<PlusIcon className="size-3.5" />
					{kind === "worker" ? "Add worker" : "Add manager"}
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>
						{kind === "worker" ? "Add worker" : "Add manager"}
					</DialogTitle>
				</DialogHeader>
				<p className="text-xs text-v2-muted">
					{kind === "worker"
						? "Workers run your services. "
						: "Managers keep the cluster state and can also run services. "}
					Use the same CPU architecture as this server.{" "}
					<a
						href="https://docs.docker.com/engine/swarm/how-swarm-mode-works/nodes/"
						target="_blank"
						rel="noopener noreferrer"
						className="text-v2-text underline-offset-2 hover:underline"
					>
						How swarm nodes work
					</a>
				</p>
				{error ? (
					<p className="rounded-md border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-400">
						{error.message}
					</p>
				) : isPending ? (
					<div className="flex justify-center py-6">
						<Loader2 className="size-5 animate-spin text-v2-muted" />
					</div>
				) : (
					<div className="flex flex-col gap-4">
						<CommandStep
							label="1. Install Docker on the new server"
							command={installCommand}
						/>
						<CommandStep
							label={`2. Join it to the cluster as a ${kind}`}
							command={data?.command ?? ""}
						/>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
};

const CommandStep = ({
	label,
	command,
}: {
	label: string;
	command: string;
}) => (
	<div className="flex flex-col gap-1.5">
		<span className="text-sm">{label}</span>
		<div className="flex items-start gap-2 rounded-lg border border-v2-line-2 bg-v2-surface-2 px-3 py-2">
			<code className="min-w-0 flex-1 break-all font-mono-v2 text-xs">
				{command}
			</code>
			<button
				type="button"
				aria-label="Copy command"
				className="text-v2-muted transition-colors hover:text-v2-text"
				onClick={() => {
					copy(command);
					toast.success("Copied to clipboard");
				}}
			>
				<CopyIcon className="size-3.5" />
			</button>
		</div>
	</div>
);
