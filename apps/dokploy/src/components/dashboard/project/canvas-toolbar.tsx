import {
	Maximize2Icon,
	MinusIcon,
	NetworkIcon,
	PlusIcon,
	SplineIcon,
	Undo2Icon,
} from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

interface Props {
	zoom: number;
	onZoom: (factor: number) => void;
	onFit: () => void;
	hasConnections: boolean;
	showConnections: boolean;
	onToggleConnections: () => void;
	arranged: boolean;
	onToggleArrange: () => void;
}

const ToolbarButton = ({ className, ...props }: ComponentProps<"button">) => (
	<button
		type="button"
		className={cn(
			"flex size-8 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground max-sm:size-11 [&_svg]:size-3.5 max-sm:[&_svg]:size-4",
			className,
		)}
		{...props}
	/>
);

const LABELLED = "border-l border-input sm:w-auto sm:gap-1.5 sm:px-2.5 text-xs";

export const CanvasToolbar = ({
	zoom,
	onZoom,
	onFit,
	hasConnections,
	showConnections,
	onToggleConnections,
	arranged,
	onToggleArrange,
}: Props) => (
	<div className="absolute bottom-5 left-6 flex overflow-hidden rounded-lg border border-input bg-card max-sm:left-4">
		<ToolbarButton aria-label="Zoom out" onClick={() => onZoom(1 / 1.2)}>
			<MinusIcon />
		</ToolbarButton>
		<span className="flex w-12 items-center justify-center border-x border-input font-sans text-[11px] text-muted-foreground">
			{Math.round(zoom * 100)}%
		</span>
		<ToolbarButton aria-label="Zoom in" onClick={() => onZoom(1.2)}>
			<PlusIcon />
		</ToolbarButton>
		<ToolbarButton
			aria-label="Fit to view"
			onClick={onFit}
			className="border-l border-input"
		>
			<Maximize2Icon />
		</ToolbarButton>
		{hasConnections && (
			<>
				<ToolbarButton
					aria-pressed={showConnections}
					onClick={onToggleConnections}
					className={cn(
						LABELLED,
						"aria-pressed:bg-accent aria-pressed:text-foreground",
					)}
				>
					<SplineIcon />
					<span className="max-sm:sr-only">Connections</span>
				</ToolbarButton>
				<ToolbarButton onClick={onToggleArrange} className={LABELLED}>
					{arranged ? <Undo2Icon /> : <NetworkIcon />}
					<span className="max-sm:sr-only">
						{arranged ? "Undo arrange" : "Arrange by connections"}
					</span>
				</ToolbarButton>
			</>
		)}
	</div>
);
