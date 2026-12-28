import { Layers, Settings, Variable } from "lucide-react";
import { useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { CONTROL_BOX, CONTROL_BUTTON } from "./canvas-controls";
import { ProjectSettings } from "./project-settings";
import { SharedVariables } from "./shared-variables";

interface Props {
	projectId: string;
	environmentId: string;
}

export const ProjectMenu = ({ projectId, environmentId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [open, setOpen] = useState(false);
	// Outlives `open`, so the popup keeps its content while it fades out.
	const [view, setView] = useState<"variables" | "settings">("variables");
	const show = (next: typeof view) => {
		setView(next);
		setOpen(true);
	};

	return (
		<>
			<DropdownMenu>
				<div className={CONTROL_BOX}>
					<DropdownMenuTrigger
						aria-label="Variables and settings"
						title="Variables and settings"
						className={cn(
							CONTROL_BUTTON,
							"data-[state=open]:bg-accent data-[state=open]:text-foreground",
						)}
					>
						<Layers className="size-3.5" />
					</DropdownMenuTrigger>
				</div>
				<DropdownMenuContent
					side="right"
					align="end"
					sideOffset={12}
					className="w-44"
				>
					{(permissions?.projectEnvVars.read ||
						permissions?.environmentEnvVars.read) && (
						<DropdownMenuItem
							className="h-8"
							onSelect={() => show("variables")}
						>
							<Variable className="text-muted-foreground" />
							Variables
						</DropdownMenuItem>
					)}
					<DropdownMenuItem className="h-8" onSelect={() => show("settings")}>
						<Settings className="text-muted-foreground" />
						Settings
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent
					aria-describedby={undefined}
					className={cn(
						"max-h-[90dvh] gap-0 overflow-hidden bg-background p-0",
						view === "variables"
							? "sm:max-w-[min(1000px,calc(100%-3rem))]"
							: "sm:max-w-[min(760px,calc(100%-3rem))]",
					)}
					// Focusing the popup itself keeps the first action button from looking selected.
					onOpenAutoFocus={(e) => {
						e.preventDefault();
						(e.currentTarget as HTMLElement).focus();
					}}
					onEscapeKeyDown={(e) => {
						// Escape in a field should not throw away what was typed.
						if ((e.target as HTMLElement).closest("input, textarea")) {
							e.preventDefault();
						}
					}}
				>
					<DialogHeader className="flex-none px-4 pt-5 pb-4 sm:px-6">
						<DialogTitle className="text-lg">
							{view === "variables" ? "Shared variables" : "Project settings"}
						</DialogTitle>
					</DialogHeader>
					<div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-6 *:flex-none sm:px-6">
						{view === "variables" ? (
							<SharedVariables
								projectId={projectId}
								environmentId={environmentId}
							/>
						) : (
							<ProjectSettings projectId={projectId} />
						)}
					</div>
				</DialogContent>
			</Dialog>
		</>
	);
};
