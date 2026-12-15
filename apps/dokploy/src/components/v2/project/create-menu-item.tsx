import type { LucideIcon } from "lucide-react";

export const CreateMenuItemContent = ({
	icon: Icon,
	label,
}: {
	icon: LucideIcon;
	label: string;
}) => (
	<span className="flex items-center gap-3">
		<Icon className="size-4 text-muted-foreground" />
		<span>{label}</span>
	</span>
);
