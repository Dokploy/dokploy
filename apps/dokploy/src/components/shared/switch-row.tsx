import { useId } from "react";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";

export const SwitchRow = ({
	label,
	description,
	checked,
	onCheckedChange,
	className,
}: {
	label: string;
	description: string;
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
	className?: string;
}) => {
	const id = useId();
	return (
		<div
			className={cn(
				"flex items-center justify-between gap-4 px-4 py-3",
				className,
			)}
		>
			<label htmlFor={id} className="flex cursor-pointer flex-col gap-0.5">
				<span className="text-sm font-medium">{label}</span>
				<span className="text-xs text-muted-foreground">{description}</span>
			</label>
			<Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
		</div>
	);
};
