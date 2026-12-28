import {
	LockIcon,
	LockOpenIcon,
	type LucideIcon,
	MaximizeIcon,
	MinusIcon,
	PlusIcon,
	WorkflowIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";

export const CONTROL_BOX =
	"flex flex-col items-center gap-0.5 rounded-xl border border-border bg-card p-1 shadow-sm";

export const CONTROL_BUTTON =
	"flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";

interface Props {
	zoom: number;
	locked: boolean;
	onZoomIn: () => void;
	onZoomOut: () => void;
	onFit: () => void;
	onTidy: () => void;
	onToggleLock: () => void;
}

export const CanvasControls = ({
	zoom,
	locked,
	onZoomIn,
	onZoomOut,
	onFit,
	onTidy,
	onToggleLock,
}: Props) => (
	<div className={CONTROL_BOX}>
		<span className="flex h-7 w-8 items-center justify-center text-[10px] font-medium tabular-nums text-muted-foreground">
			{Math.round(zoom * 100)}%
		</span>
		<span aria-hidden className="mb-0.5 h-px w-6 bg-border" />
		<ControlButton icon={PlusIcon} label="Zoom in" onClick={onZoomIn} />
		<ControlButton icon={MinusIcon} label="Zoom out" onClick={onZoomOut} />
		<ControlButton icon={MaximizeIcon} label="Fit to view" onClick={onFit} />
		<ControlButton
			icon={WorkflowIcon}
			label="Tidy up"
			disabled={locked}
			onClick={onTidy}
		/>
		<ControlButton
			icon={locked ? LockIcon : LockOpenIcon}
			label={locked ? "Unlock cards" : "Lock cards in place"}
			pressed={locked}
			onClick={onToggleLock}
		/>
	</div>
);

const ControlButton = ({
	icon: Icon,
	label,
	pressed,
	disabled,
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	pressed?: boolean;
	disabled?: boolean;
	onClick: () => void;
}) => (
	<button
		type="button"
		aria-label={label}
		title={label}
		aria-pressed={pressed}
		disabled={disabled}
		onClick={onClick}
		className={cn(CONTROL_BUTTON, pressed && "bg-accent text-foreground")}
	>
		<Icon className="size-3.5" />
	</button>
);
