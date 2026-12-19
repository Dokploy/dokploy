import { Loader2 } from "lucide-react";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { TabIndicator } from "~/components/ui/tab-indicator";
import { cn } from "~/lib/utils";

type Container = {
	containerId: string;
	name: string;
	state: string;
	status?: string;
	currentState?: string;
	node?: string;
};

const STATE_DOT: Record<string, string> = {
	running: "bg-green-600 dark:bg-green-500",
	ready: "bg-green-600 dark:bg-green-500",
	starting: "bg-yellow-600 dark:bg-yellow-500",
	restarting: "bg-yellow-600 dark:bg-yellow-500",
	created: "bg-sky-500",
	accepted: "bg-sky-500",
	exited: "bg-destructive",
	shutdown: "bg-destructive",
	dead: "bg-destructive",
};

export const ContainerSelect = ({
	containers,
	value,
	onChange,
	isLoading,
	mode,
	onModeChange,
}: {
	containers?: Container[];
	value?: string;
	onChange: (containerId: string) => void;
	isLoading: boolean;
	mode?: "native" | "swarm";
	onModeChange?: (mode: "native" | "swarm") => void;
}) => (
	<div className="flex items-center gap-2">
		<Select onValueChange={onChange} value={value}>
			<SelectTrigger className="min-w-0 flex-1">
				{isLoading ? (
					<span className="flex items-center gap-2 text-muted-foreground">
						<Loader2 className="size-3.5 animate-spin" />
						Loading containers
					</span>
				) : (
					<SelectValue
						placeholder={
							containers?.length ? "Select a container" : "No containers"
						}
					/>
				)}
			</SelectTrigger>
			<SelectContent>
				{containers?.map((container) => (
					<SelectItem key={container.containerId} value={container.containerId}>
						<span className="flex min-w-0 items-center gap-2">
							<span
								className={cn(
									"size-1.5 shrink-0 rounded-full",
									STATE_DOT[container.state] ?? "bg-muted-foreground",
								)}
								title={container.state}
							/>
							<span className="truncate">{container.name}</span>
							<span className="shrink-0 text-xs text-muted-foreground">
								{[container.status ?? container.currentState, container.node]
									.filter(Boolean)
									.join(" · ")}
							</span>
						</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
		{mode && onModeChange && (
			<div className="relative isolate flex h-10 shrink-0 items-center rounded-lg border border-border p-0.5">
				{(["native", "swarm"] as const).map((option) => (
					<button
						key={option}
						type="button"
						aria-pressed={mode === option}
						onClick={() => onModeChange(option)}
						className={cn(
							"h-full rounded-md px-3 text-xs capitalize transition-colors",
							mode === option
								? "bg-foreground/10 font-medium text-foreground"
								: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
						)}
					>
						{option}
					</button>
				))}
				<TabIndicator variant="pill" />
			</div>
		)}
	</div>
);
