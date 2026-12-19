import type React from "react";
import { lazy, Suspense } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
export const DockerLogsId = lazy(() =>
	import("~/components/dashboard/docker/logs/docker-logs-id").then((e) => ({
		default: e.DockerLogsId,
	})),
);

interface Props {
	containerId: string;
	children?: React.ReactNode;
	serverId?: string | null;
}

export const ShowDockerModalStackLogs = ({
	containerId,
	children,
	serverId,
}: Props) => {
	return (
		<Dialog>
			<DialogTrigger asChild>
				<DropdownMenuItem
					className="w-full cursor-pointer space-x-3"
					onSelect={(e) => e.preventDefault()}
				>
					{children}
				</DropdownMenuItem>
			</DialogTrigger>
			<DialogContent className="h-[85vh] overflow-hidden sm:max-w-7xl">
				<DialogHeader>
					<DialogTitle>Logs</DialogTitle>
					<DialogDescription className="font-mono text-xs">
						{containerId}
					</DialogDescription>
				</DialogHeader>
				<div className="flex min-h-0 flex-1 flex-col">
					<Suspense>
						<DockerLogsId
							containerId={containerId || ""}
							serverId={serverId}
							fill
							runType="swarm"
						/>
					</Suspense>
				</div>
			</DialogContent>
		</Dialog>
	);
};
