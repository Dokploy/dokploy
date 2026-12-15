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
	create: { label: "Created", dot: "bg-v2-ok" },
	update: { label: "Updated", dot: "bg-v2-info" },
	delete: { label: "Deleted", dot: "bg-v2-err" },
	deploy: { label: "Deployed", dot: "bg-v2-build" },
	cancel: { label: "Cancelled", dot: "bg-v2-warn" },
	redeploy: { label: "Redeployed", dot: "bg-v2-build" },
	login: { label: "Login", dot: "bg-v2-faint" },
	logout: { label: "Logout", dot: "bg-v2-faint" },
	download: { label: "Downloaded", dot: "bg-v2-info" },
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
			className="inline-flex items-center gap-1 uppercase tracking-[inherit] hover:text-v2-text"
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

	if (!metadata) return <span className="text-v2-faint">—</span>;

	return (
		<Dialog>
			<DialogTrigger asChild>
				<button
					type="button"
					className="text-xs text-v2-muted underline-offset-4 hover:text-v2-text hover:underline"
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
					className="max-h-[400px] min-h-[160px] overflow-auto rounded-md border border-v2-line-2"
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
			<span className="whitespace-nowrap text-v2-muted">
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
			<span className="text-v2-text">{row.getValue("userEmail")}</span>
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
				<span className="inline-flex items-center gap-2 whitespace-nowrap text-v2-text">
					<span
						className={`size-1.5 rounded-full ${config?.dot ?? "bg-v2-faint"}`}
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
			<span className="text-v2-muted">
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
			<span className="block max-w-[220px] truncate text-v2-text">
				{(row.getValue("resourceName") as string) ?? "—"}
			</span>
		),
	},
	{
		accessorKey: "userRole",
		meta: { label: "Role" },
		header: "Role",
		cell: ({ row }) => (
			<span className="capitalize text-v2-muted">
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
