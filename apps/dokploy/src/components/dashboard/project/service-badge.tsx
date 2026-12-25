import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { cn } from "~/lib/utils";
import type { CanvasService } from "./services";

export const ServiceBadge = ({
	service,
	className,
}: {
	service: Pick<CanvasService, "type" | "icon">;
	className?: string;
}) => (
	<span className={cn("size-5 flex-none text-muted-foreground", className)}>
		<ServiceTypeIcon
			type={service.type}
			icon={service.icon}
			className="size-full"
		/>
	</span>
);
