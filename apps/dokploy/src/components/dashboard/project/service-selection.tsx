import { useId } from "react";
import { Checkbox } from "~/components/ui/checkbox";
import { cn } from "~/lib/utils";
import { BulkActions } from "./bulk-actions";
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

interface SelectionBarProps {
	services: CanvasService[];
	selectedIds: string[];
	environmentId: string;
	onChange: (ids: string[]) => void;
	className?: string;
}

export const SelectionBar = ({
	services,
	selectedIds,
	environmentId,
	onChange,
	className,
}: SelectionBarProps) => {
	const id = useId();
	const selected = services.filter((s) => selectedIds.includes(s.id));

	if (selected.length === 0) return null;

	return (
		<div className={cn("flex items-center gap-4", className)}>
			<label
				htmlFor={id}
				className="flex items-center gap-2 text-sm text-muted-foreground"
			>
				<Checkbox
					id={id}
					aria-label="Select all"
					checked={selected.length === services.length}
					onCheckedChange={(checked) =>
						onChange(checked === true ? services.map((s) => s.id) : [])
					}
				/>
				{selected.length} selected
			</label>
			<BulkActions
				services={selected}
				environmentId={environmentId}
				onDone={onChange}
			/>
		</div>
	);
};

export const toggleId = (ids: string[], id: string) =>
	ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
