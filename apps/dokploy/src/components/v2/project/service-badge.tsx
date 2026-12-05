import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { cn } from "~/lib/utils";
import type { CanvasService } from "./services";

const TONE: Partial<Record<CanvasService["type"], string>> = {
	application: "bg-v2-info/15 text-v2-info ring-v2-info/45",
	compose: "bg-orange-400/15 text-orange-400 ring-orange-400/45",
};

interface Props {
	service: Pick<CanvasService, "type" | "icon">;
	className?: string;
}

export const ServiceBadge = ({ service, className }: Props) => (
	<span
		className={cn(
			"flex size-8 flex-none items-center justify-center ring-1 ring-inset",
			TONE[service.type] ?? "bg-sky-400/15 text-sky-400 ring-sky-400/45",
			className,
		)}
	>
		<ServiceTypeIcon type={service.type} icon={service.icon} />
	</span>
);
