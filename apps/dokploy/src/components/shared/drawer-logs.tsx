import { Loader2, Search } from "lucide-react";
import { useState } from "react";
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
} from "~/components/ui/sheet";
import { CopyLogsButton } from "../dashboard/application/deployments/show-deployment";
import type { LogLine } from "../dashboard/docker/logs/utils";
import { VirtualLogList } from "../dashboard/docker/logs/virtual-log-list";

interface Props {
	isOpen: boolean;
	onClose: () => void;
	filteredLogs: LogLine[];
	title?: string;
}

export const DrawerLogs = ({
	isOpen,
	onClose,
	filteredLogs,
	title = "Deployment logs",
}: Props) => {
	const [filter, setFilter] = useState("");
	const term = filter.trim().toLowerCase();
	const logs = term
		? filteredLogs.filter((log) => log.message.toLowerCase().includes(term))
		: filteredLogs;

	return (
		<Sheet
			open={!!isOpen}
			onOpenChange={() => {
				setFilter("");
				onClose();
			}}
		>
			<SheetContent
				aria-describedby={undefined}
				className="flex w-full flex-col gap-0 p-0 sm:max-w-[820px]!"
			>
				<SheetHeader className="border-b border-border px-6 pt-5 pb-4">
					<SheetTitle className="text-lg font-medium">{title}</SheetTitle>
				</SheetHeader>
				<div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
					<div className="flex items-center gap-2">
						<label className="app-field flex h-9 min-w-0 flex-1 items-center gap-2.5 border px-3">
							<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
							<input
								type="search"
								placeholder="Filter logs"
								value={filter}
								onChange={(e) => setFilter(e.target.value)}
								className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
							/>
						</label>
						<span className="mr-1 text-xs tabular-nums text-muted-foreground">
							{logs.length} lines
						</span>
						<CopyLogsButton logs={logs} />
					</div>
					<VirtualLogList
						logs={logs}
						noTimestamp
						className="min-h-0 flex-1 bg-background"
					>
						<div className="flex h-full items-center justify-center text-muted-foreground">
							<Loader2 className="size-5 animate-spin" />
						</div>
					</VirtualLogList>
				</div>
			</SheetContent>
		</Sheet>
	);
};
