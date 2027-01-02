import { useId } from "react";
import { Checkbox } from "~/components/ui/checkbox";
import { cn } from "~/lib/utils";
import type { CanvasService } from "./services";

export const SELECTED_NODE_CLASS =
	"border-muted-foreground/30 bg-muted hover:border-muted-foreground/30";

interface ServiceCheckboxProps {
	name: string;
	selected: boolean;
	onToggle: () => void;
}

/** Goes in a `group/card relative` wrapper next to the ServiceCard, which is itself a button. */
export const ServiceCheckbox = ({
	name,
	selected,
	onToggle,
}: ServiceCheckboxProps) => (
	<Checkbox
		aria-label={`Select ${name}`}
		checked={selected}
		onCheckedChange={onToggle}
		className={cn(
			"absolute right-4 bottom-4 size-5 lg:right-auto lg:-bottom-1.5 lg:-left-1.5 border-muted-foreground/60 bg-background transition-opacity data-checked:border-muted-foreground/60 data-checked:bg-accent data-checked:text-foreground dark:bg-background dark:data-checked:bg-accent",
			!selected &&
				"opacity-0 focus-visible:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100",
		)}
	/>
);

interface SelectAllProps {
	services: CanvasService[];
	selectedCount: number;
	onChange: (ids: string[]) => void;
}

export const SelectAll = ({
	services,
	selectedCount,
	onChange,
}: SelectAllProps) => {
	const id = useId();

	return (
		<label
			htmlFor={id}
			className="flex items-center gap-2 text-sm whitespace-nowrap text-muted-foreground"
		>
			<Checkbox
				id={id}
				aria-label="Select all"
				checked={selectedCount === services.length}
				onCheckedChange={(checked) =>
					onChange(checked === true ? services.map((s) => s.id) : [])
				}
			/>
			{selectedCount > 0 ? `${selectedCount} selected` : "Select all"}
		</label>
	);
};

export const toggleId = (ids: string[], id: string) =>
	ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
