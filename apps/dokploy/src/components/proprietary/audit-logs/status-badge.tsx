import type { AuditStatus } from "@dokploy/server/db/schema";
import { STATUS_LABELS } from "./labels";

export function StatusBadge({ status }: { status: AuditStatus }) {
	return (
		<span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-normal text-destructive">
			{STATUS_LABELS[status]}
		</span>
	);
}
