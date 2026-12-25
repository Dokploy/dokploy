import type { ComponentType } from "react";

export const CreateMenuItemContent = ({
	icon: Icon,
	label,
}: {
	icon: ComponentType<{ className?: string }>;
	label: string;
}) => (
	<span className="flex items-center gap-3">
		<Icon className="size-4 text-muted-foreground" />
		<span>{label}</span>
	</span>
);
