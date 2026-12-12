import { ChevronDown } from "lucide-react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import type { RouterOutputs } from "~/utils/api";

interface Props {
	environments: RouterOutputs["environment"]["byProjectId"];
	currentId: string;
	onSelect: (environmentId: string) => void;
}

export const EnvironmentSwitcher = ({
	environments,
	currentId,
	onSelect,
}: Props) => {
	const current = environments.find((e) => e.environmentId === currentId);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label="Switch environment"
				className="inline-flex h-8 items-center gap-2 border border-v2-border bg-v2-surface px-2.5 text-[13px] hover:border-white/25 hover:bg-v2-hover rounded-md"
			>
				{current?.name}
				<ChevronDown className="size-3 text-v2-muted" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-56">
				{environments.map((environment) => (
					<DropdownMenuItem
						key={environment.environmentId}
						className="h-[34px] gap-2"
						onSelect={() => onSelect(environment.environmentId)}
					>
						<span className="flex-1 truncate">{environment.name}</span>
						{environment.environmentId === currentId && (
							<span className="font-mono-v2 text-[11px] text-v2-faint">
								CURRENT
							</span>
						)}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
