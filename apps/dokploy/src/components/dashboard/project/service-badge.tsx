import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import type { CanvasService } from "./services";

export const ServiceBadge = ({
	service,
}: {
	service: Pick<CanvasService, "type" | "icon">;
}) => (
	<span className="flex-none text-muted-foreground">
		<ServiceTypeIcon
			type={service.type}
			icon={service.icon}
			className="size-5.5 stroke-[1.5]"
		/>
	</span>
);
