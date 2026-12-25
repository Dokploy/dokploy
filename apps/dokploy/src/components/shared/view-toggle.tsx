import type { LucideIcon } from "lucide-react";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

interface Props<T extends string> {
	value: T;
	onChange: (value: T) => void;
	options: readonly { value: T; label: string; icon: LucideIcon }[];
}

export const ViewToggle = <T extends string>({
	value,
	onChange,
	options,
}: Props<T>) => (
	<TooltipProvider delayDuration={200}>
		<div className="flex h-9 flex-none overflow-hidden rounded-lg border border-input bg-card">
			{options.map(({ value: option, label, icon: Icon }) => (
				<Tooltip key={option}>
					<TooltipTrigger asChild>
						<button
							type="button"
							aria-label={label}
							aria-pressed={option === value}
							onClick={() => onChange(option)}
							className={cn(
								"inline-flex w-10 items-center justify-center transition-colors",
								option === value
									? "bg-foreground/10 text-foreground"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<Icon className="size-4" />
						</button>
					</TooltipTrigger>
					<TooltipContent sideOffset={6}>{label}</TooltipContent>
				</Tooltip>
			))}
		</div>
	</TooltipProvider>
);
