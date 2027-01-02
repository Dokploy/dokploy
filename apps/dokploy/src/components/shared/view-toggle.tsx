import type { LucideIcon } from "lucide-react";
import { cn } from "~/lib/utils";

interface Props<View extends string> {
	label: string;
	views: readonly { id: View; label: string; icon: LucideIcon }[];
	value: View;
	onChange: (view: View) => void;
}

export const ViewToggle = <View extends string>({
	label,
	views,
	value,
	onChange,
}: Props<View>) => (
	<fieldset
		aria-label={label}
		className="flex flex-none gap-0.5 rounded-lg border border-border p-0.5"
	>
		{views.map(({ id, label, icon: Icon }) => (
			<button
				key={id}
				type="button"
				aria-label={label}
				title={label}
				aria-pressed={id === value}
				onClick={() => onChange(id)}
				className={cn(
					"flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground",
					id === value && "bg-accent text-foreground",
				)}
			>
				<Icon className="size-4" />
			</button>
		))}
	</fieldset>
);
