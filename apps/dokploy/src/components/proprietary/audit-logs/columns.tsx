import type { AuditLog } from "@dokploy/server/db/schema";
import type { ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import { ArrowUpDown } from "lucide-react";
import React from "react";
import { CodeEditor } from "~/components/shared/code-editor";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";

const ACTION_CONFIG: Record<string, { label: string; dot: string }> = {
	create: { label: "Created", dot: "bg-green-600 dark:bg-green-500" },
	update: { label: "Updated", dot: "bg-blue-600 dark:bg-blue-400" },
	delete: { label: "Deleted", dot: "bg-destructive" },
	deploy: { label: "Deployed", dot: "bg-orange-600 dark:bg-orange-400" },
	cancel: { label: "Cancelled", dot: "bg-yellow-600 dark:bg-yellow-500" },
	redeploy: { label: "Redeployed", dot: "bg-orange-600 dark:bg-orange-400" },
	login: { label: "Login", dot: "bg-muted-foreground/70" },
	logout: { label: "Logout", dot: "bg-muted-foreground/70" },
	download: { label: "Downloaded", dot: "bg-blue-600 dark:bg-blue-400" },
};

function SortHeader({
	label,
	onClick,
}: {
	label: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="inline-flex items-center gap-1 uppercase tracking-[inherit] hover:text-foreground"
		>
			{label}
			<ArrowUpDown className="size-3" />
		</button>
	);
}

const RESOURCE_LABELS: Record<string, string> = {
	project: "Project",
	service: "Service",
	environment: "Environment",
	deployment: "Deployment",
	user: "User",
	invitation: "Invitation",
	customRole: "Custom Role",
	domain: "Domain",
	certificate: "Certificate",
	registry: "Registry",
	server: "Server",
	sshKey: "SSH Key",
	gitProvider: "Git Provider",
	notification: "Notification",
	settings: "Settings",
	session: "Session",
	network: "Network",
	telemetryProvider: "Logs & Metrics",
	sandbox: "Sandbox",
};

function MetadataCell({ metadata }: { metadata: string | null }) {
	const formatted = React.useMemo(() => {
		if (!metadata) return "";
		try {
			return JSON.stringify(JSON.parse(metadata), null, 2);
		} catch {
			return metadata;
		}
	}, [metadata]);

	if (!metadata) return <span className="text-muted-foreground/70">—</span>;

	return (
		<Dialog>
			<DialogTrigger asChild>
				<button
					type="button"
					className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
				>
					View
				</button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Metadata</DialogTitle>
				</DialogHeader>
				<CodeEditor
					value={formatted}
					language="json"
					lineNumbers={false}
					readOnly
					className="max-h-[400px] min-h-[160px] overflow-auto rounded-md border border-border"
				/>
			</DialogContent>
		</Dialog>
	);
}

export const columns: ColumnDef<AuditLog>[] = [
	{
		accessorKey: "createdAt",
		meta: { label: "Date" },
		header: ({ column }) => (
			<SortHeader
				label="Date"
				onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
			/>
		),
		cell: ({ row }) => (
			<span className="whitespace-nowrap text-muted-foreground">
				{format(new Date(row.getValue("createdAt")), "MMM d, yyyy HH:mm")}
			</span>
		),
	},
	{
		accessorKey: "userEmail",
		meta: { label: "User" },
		header: ({ column }) => (
			<SortHeader
				label="User"
				onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
			/>
		),
		cell: ({ row }) => (
			<span className="text-foreground">{row.getValue("userEmail")}</span>
		),
	},
	{
		accessorKey: "action",
		meta: { label: "Action" },
		header: ({ column }) => (
			<SortHeader
				label="Action"
				onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
			/>
		),
		cell: ({ row }) => {
			const action = row.getValue("action") as string;
			const config = ACTION_CONFIG[action];
			return (
				<span className="inline-flex items-center gap-2 whitespace-nowrap text-foreground">
					<span
						className={`size-1.5 rounded-full ${config?.dot ?? "bg-muted-foreground/70"}`}
					/>
					{config?.label ?? action}
				</span>
			);
		},
	},
	{
		accessorKey: "resourceType",
		meta: { label: "Resource" },
		header: "Resource",
		cell: ({ row }) => (
			<span className="text-muted-foreground">
				{RESOURCE_LABELS[row.getValue("resourceType") as string] ??
					row.getValue("resourceType")}
			</span>
		),
	},
	{
		accessorKey: "resourceName",
		meta: { label: "Name" },
		header: "Name",
		cell: ({ row }) => (
			<span className="block max-w-[220px] truncate text-foreground">
				{(row.getValue("resourceName") as string) ?? "—"}
			</span>
		),
	},
	{
		accessorKey: "userRole",
		meta: { label: "Role" },
		header: "Role",
		cell: ({ row }) => (
			<span className="capitalize text-muted-foreground">
				{row.getValue("userRole")}
			</span>
		),
	},
	{
		accessorKey: "metadata",
		meta: { label: "Metadata" },
		header: "Metadata",
		cell: ({ row }) => <MetadataCell metadata={row.getValue("metadata")} />,
	},
];
