import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

interface Props {
	column: string;
	label: string;
	first: "asc" | "desc";
	sort?: string;
	onSortChange: (sort?: string) => void;
	icon?: ReactNode;
	className?: string;
}

export const SortHeader = ({
	column,
	label,
	first,
	sort,
	onSortChange,
	icon,
	className,
}: Props) => {
	const cycle = [
		`${column}-${first}`,
		`${column}-${first === "asc" ? "desc" : "asc"}`,
	];
	const active = !!sort && cycle.includes(sort);
	const next = active ? cycle[cycle.indexOf(sort) + 1] : cycle[0];
	const Icon = !active
		? ChevronsUpDown
		: sort.endsWith("-asc")
			? ArrowUp
			: ArrowDown;

	return (
		<button
			type="button"
			aria-label={`Sort by ${label.toLowerCase()}`}
			onClick={() => onSortChange(next)}
			className={cn(
				"inline-flex items-center gap-1.5 whitespace-nowrap uppercase transition-colors hover:text-foreground",
				active && "text-foreground",
				className,
			)}
		>
			{icon}
			{label}
			<Icon className="size-3" />
		</button>
	);
};
