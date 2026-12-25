import { Ban, MoreHorizontal, Play, Rocket, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import type { ServiceNodeAction } from "./services";

export type BulkDialog = "move" | "duplicate" | "delete";

const DIALOG_LABEL: Record<BulkDialog, string> = {
	move: "Move to…",
	duplicate: "Duplicate…",
	delete: "Delete…",
};

interface Props {
	count: number;
	total: number;
	running: boolean;
	onSelectAll?: () => void;
	onClear: () => void;
	onAction?: (action: ServiceNodeAction) => void;
	dialogs: BulkDialog[];
	onDialog: (dialog: BulkDialog) => void;
}

export const BulkActions = ({
	count,
	total,
	running,
	onSelectAll,
	onClear,
	onAction,
	dialogs,
	onDialog,
}: Props) => (
	<div
		role="toolbar"
		aria-label="Bulk actions"
		className="absolute bottom-5 left-1/2 z-10 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1 rounded-lg border border-input bg-card p-1.5 shadow-lg max-lg:bottom-16 max-sm:gap-0"
	>
		<span className="whitespace-nowrap px-2 text-[13px] tabular-nums">
			{count}
			<span className="max-sm:sr-only"> selected</span>
		</span>
		{onSelectAll && count < total && (
			<Button
				variant="ghost"
				size="sm"
				className="max-sm:hidden"
				onClick={onSelectAll}
			>
				Select all
			</Button>
		)}
		<span aria-hidden className="mx-1 h-5 w-px bg-border max-sm:hidden" />
		{onAction && (
			<>
				<Button
					size="sm"
					isLoading={running}
					onClick={() => onAction("deploy")}
				>
					<Rocket className="max-sm:hidden" />
					Deploy
				</Button>
				<Button
					variant="ghost"
					size="sm"
					disabled={running}
					onClick={() => onAction("start")}
				>
					<Play className="max-sm:hidden" />
					Start
				</Button>
				<Button
					variant="ghost"
					size="sm"
					disabled={running}
					className="text-destructive hover:text-destructive"
					onClick={() => onAction("stop")}
				>
					<Ban className="max-sm:hidden" />
					Stop
				</Button>
			</>
		)}
		{dialogs.length > 0 && (
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="More bulk actions"
						disabled={running}
					>
						<MoreHorizontal className="size-4" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" side="top" className="w-40">
					{dialogs.map((dialog) => (
						<DropdownMenuItem
							key={dialog}
							className={
								dialog === "delete"
									? "text-destructive focus:text-destructive"
									: undefined
							}
							onSelect={() => onDialog(dialog)}
						>
							{DIALOG_LABEL[dialog]}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		)}
		<Button
			variant="ghost"
			size="icon-sm"
			className="text-muted-foreground"
			aria-label="Clear selection"
			disabled={running}
			onClick={onClear}
		>
			<X className="size-4" />
		</Button>
	</div>
);
