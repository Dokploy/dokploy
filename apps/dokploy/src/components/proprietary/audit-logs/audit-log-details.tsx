import type { AuditLog } from "@dokploy/server/db/schema";
import { format } from "date-fns";
import { ChevronDown, ChevronUp, Link2 } from "lucide-react";
import type React from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "~/components/ui/sheet";
import { describeAgent } from "~/lib/user-agent";
import { describeAccess, describeEvent, parseMetadata } from "./labels";
import { StatusBadge } from "./status-badge";

type AuditChange = NonNullable<AuditLog["changes"]>[number];

const formatValue = (value: unknown) => {
	if (value === null || value === undefined || value === "") return "empty";
	return typeof value === "string" ? value : JSON.stringify(value, null, 2);
};

function Section({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}) {
	return (
		<section className="flex flex-col gap-2">
			<h3 className="app-label">{title}</h3>
			<div className="divide-y divide-border rounded-lg border border-border">
				{children}
			</div>
		</section>
	);
}

function Row({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	if (!children) return null;
	return (
		<div className="flex gap-4 px-3 py-2 text-[13px]">
			<span className="w-28 shrink-0 text-muted-foreground">{label}</span>
			<span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">
				{children}
			</span>
		</div>
	);
}

function Change({ change }: { change: AuditChange }) {
	return (
		<div className="flex flex-col gap-1.5 px-3 py-2 text-[13px]">
			<span className="font-medium text-foreground">{change.field}</span>
			{"redacted" in change ? (
				<span className="text-muted-foreground">Changed, value hidden</span>
			) : "added" in change ? (
				<div className="flex flex-col gap-0.5 break-words font-mono text-xs">
					{change.added.map((key) => (
						<span key={key} className="text-green-600 dark:text-green-500">
							+ {key}
						</span>
					))}
					{change.removed.map((key) => (
						<span key={key} className="text-destructive">
							- {key}
						</span>
					))}
					{change.changed.map((key) => (
						<span key={key} className="text-muted-foreground">
							~ {key}
						</span>
					))}
				</div>
			) : (
				<div className="flex flex-col gap-0.5 whitespace-pre-wrap break-words font-mono text-xs">
					<span className="text-destructive">
						- {formatValue(change.before)}
					</span>
					<span className="text-green-600 dark:text-green-500">
						+ {formatValue(change.after)}
					</span>
				</div>
			)}
		</div>
	);
}

export function AuditLogDetails({
	log,
	onClose,
	onMove,
}: {
	log: AuditLog | null;
	onClose: () => void;
	onMove: (step: 1 | -1) => void;
}) {
	const metadata = Object.entries(parseMetadata(log?.metadata ?? null));

	const handleCopyLink = async () => {
		try {
			await navigator.clipboard.writeText(window.location.href);
			toast.success("Link copied");
		} catch {
			toast.error("Failed to copy the link");
		}
	};

	return (
		<Sheet
			modal={false}
			open={!!log}
			onOpenChange={(open) => !open && onClose()}
		>
			<SheetContent
				className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md"
				onOpenAutoFocus={(e) => e.preventDefault()}
				onInteractOutside={(e) => e.preventDefault()}
			>
				{log && (
					<>
						<SheetHeader className="pb-0">
							<div className="mb-3 flex items-center gap-1">
								<Button
									variant="outline"
									size="icon-sm"
									aria-label="Previous event"
									title="Previous event (↑)"
									onClick={() => onMove(-1)}
								>
									<ChevronUp />
								</Button>
								<Button
									variant="outline"
									size="icon-sm"
									aria-label="Next event"
									title="Next event (↓)"
									onClick={() => onMove(1)}
								>
									<ChevronDown />
								</Button>
								<Button
									variant="outline"
									size="icon-sm"
									aria-label="Copy link"
									title="Copy link"
									onClick={handleCopyLink}
								>
									<Link2 />
								</Button>
							</div>
							<SheetTitle className="flex items-center gap-2">
								{describeEvent(log)}
								{log.status !== "success" && (
									<StatusBadge status={log.status} />
								)}
							</SheetTitle>
							<SheetDescription className="break-words">
								{[log.resourceName, format(log.createdAt, "MMM d, HH:mm:ss")]
									.filter(Boolean)
									.join(" · ")}
							</SheetDescription>
						</SheetHeader>
						<div className="flex flex-col gap-6 px-6 pb-6">
							{log.changes && (
								<Section title="Changes">
									{log.changes.map((change) => (
										<Change key={change.field} change={change} />
									))}
								</Section>
							)}
							{metadata.length > 0 && (
								<Section title="Details">
									{metadata.map(([key, value]) => (
										<Row key={key} label={key}>
											{formatValue(value)}
										</Row>
									))}
								</Section>
							)}
							<Section title="Actor">
								<Row label="User">{log.userEmail}</Row>
								<Row label="Role">
									<span className="capitalize">{log.userRole}</span>
								</Row>
								<Row label="IP address">{log.ip}</Row>
								<Row label="Access">{describeAccess(log)}</Row>
								{log.impersonatedBy && (
									<Row label="Impersonated">Yes, by {log.impersonatedBy}</Row>
								)}
								{log.userAgent && (
									<Row label="Device">
										<span title={log.userAgent}>
											{describeAgent(log.userAgent)}
										</span>
									</Row>
								)}
							</Section>
							<Section title="Event">
								<Row label="Date">
									{format(log.createdAt, "MMM d, yyyy HH:mm:ss xxx")}
								</Row>
								<Row label="Operation">{log.operation}</Row>
								<Row label="Resource ID">{log.resourceId}</Row>
								<Row label="Event ID">{log.id}</Row>
							</Section>
						</div>
					</>
				)}
			</SheetContent>
		</Sheet>
	);
}
