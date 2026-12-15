import { PlusIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { AddManager } from "./manager/add-manager";
import { AddWorker } from "./workers/add-worker";

interface Props {
	serverId?: string;
	kind: "worker" | "manager";
	disabled?: boolean;
}

export const AddNode = ({ serverId, kind, disabled }: Props) => (
	<Dialog>
		<DialogTrigger asChild>
			<Button size="xs" variant="outline" disabled={disabled}>
				<PlusIcon className="size-3.5" />
				{kind === "worker" ? "Add worker" : "Add manager"}
			</Button>
		</DialogTrigger>
		<DialogContent className="sm:max-w-3xl">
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
			{kind === "worker" ? (
				<AddWorker serverId={serverId} />
			) : (
				<AddManager serverId={serverId} />
			)}
		</DialogContent>
	</Dialog>
);
