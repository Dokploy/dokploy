import type { ColumnDef } from "@tanstack/react-table";
import copy from "copy-to-clipboard";
import { ArrowUpDown, Copy, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { ShowContainerConfig } from "../config/show-container-config";
import { FilesExplorerModal } from "../files/files-explorer-modal";
import { ShowDockerModalLogs } from "../logs/show-docker-modal-logs";
import { ShowContainerMounts } from "../mounts/show-container-mounts";
import { ShowContainerNetworks } from "../networks/show-container-networks";
import { RemoveContainerDialog } from "../remove/remove-container";
import { DockerTerminalModal } from "../terminal/docker-terminal-modal";
import { UploadFileModal } from "../upload/upload-file-modal";
import type { Container } from "./show-containers";

export const columns: ColumnDef<Container>[] = [
	{
		accessorKey: "name",
		header: ({ column }) => {
			return (
				<Button
					variant="ghost"
					size="sm"
					className="-ml-2 h-7 px-2 text-xs font-normal text-muted-foreground"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					Name
					<ArrowUpDown className="size-3" />
				</Button>
			);
		},
		cell: ({ row }) => {
			const value = row.getValue("name") as string;
			return (
				<div className="max-w-[18rem] truncate" title={value}>
					{value}
				</div>
			);
		},
	},
	{
		accessorKey: "state",
		filterFn: "equals",
		header: ({ column }) => {
			return (
				<Button
					variant="ghost"
					size="sm"
					className="-ml-2 h-7 px-2 text-xs font-normal text-muted-foreground"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					State
					<ArrowUpDown className="size-3" />
				</Button>
			);
		},
		cell: ({ row }) => {
			const value = row.getValue("state") as string;
			return (
				<StatusPill
					tone={
						value === "running"
							? "success"
							: value === "exited" || value === "dead"
								? "error"
								: value === "restarting" || value === "paused"
									? "warning"
									: "muted"
					}
				>
					{value}
				</StatusPill>
			);
		},
	},
	{
		accessorKey: "status",
		header: ({ column }) => {
			return (
				<Button
					variant="ghost"
					size="sm"
					className="-ml-2 h-7 px-2 text-xs font-normal text-muted-foreground"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					Status
					<ArrowUpDown className="size-3" />
				</Button>
			);
		},
		cell: ({ row }) => {
			return (
				<div className="text-xs text-muted-foreground">
					{row.getValue("status")}
				</div>
			);
		},
	},
	{
		accessorKey: "image",
		header: ({ column }) => {
			return (
				<Button
					variant="ghost"
					size="sm"
					className="-ml-2 h-7 px-2 text-xs font-normal text-muted-foreground"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					Image
					<ArrowUpDown className="size-3" />
				</Button>
			);
		},
		cell: ({ row }) => (
			<div className="text-xs text-muted-foreground">
				{row.getValue("image")}
			</div>
		),
	},
	{
		accessorKey: "ports",
		header: ({ column }) => {
			return (
				<Button
					variant="ghost"
					size="sm"
					className="-ml-2 h-7 px-2 text-xs font-normal text-muted-foreground"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					Ports
					<ArrowUpDown className="size-3" />
				</Button>
			);
		},
		cell: ({ row }) => {
			const value = row.getValue("ports") as string;
			return (
				<div
					className="max-w-[16rem] truncate text-xs text-muted-foreground"
					title={value}
				>
					{value}
				</div>
			);
		},
	},
	{
		id: "actions",
		enableHiding: false,
		cell: ({ row }) => {
			const container = row.original;

			return (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button variant="ghost" className="h-8 w-8 p-0">
							<span className="sr-only">Open menu</span>
							<MoreHorizontal className="h-4 w-4" />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						<DropdownMenuLabel>Actions</DropdownMenuLabel>
						<DropdownMenuItem
							onClick={() => {
								copy(container.containerId);
								toast.success("Container ID copied to clipboard");
							}}
						>
							<Copy className="text-muted-foreground" />
							Copy Container ID
						</DropdownMenuItem>
						<ShowDockerModalLogs
							containerId={container.containerId}
							serverId={container.serverId}
						>
							View Logs
						</ShowDockerModalLogs>
						<ShowContainerConfig
							containerId={container.containerId}
							serverId={container.serverId || ""}
						/>
						<ShowContainerMounts
							containerId={container.containerId}
							serverId={container.serverId || ""}
						/>
						<ShowContainerNetworks
							containerId={container.containerId}
							serverId={container.serverId || ""}
						/>
						<DockerTerminalModal
							containerId={container.containerId}
							serverId={container.serverId || ""}
						>
							Terminal
						</DockerTerminalModal>
						<FilesExplorerModal
							containerId={container.containerId}
							serverId={container.serverId || undefined}
						>
							Browse Files
						</FilesExplorerModal>
						<UploadFileModal
							containerId={container.containerId}
							serverId={container.serverId || undefined}
						>
							Upload File
						</UploadFileModal>
						<RemoveContainerDialog
							containerId={container.containerId}
							serverId={container.serverId ?? undefined}
						/>
					</DropdownMenuContent>
				</DropdownMenu>
			);
		},
	},
];
