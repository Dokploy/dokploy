import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { cn } from "~/lib/utils";
import type { CanvasService } from "./services";

const TINT = {
	application:
		"text-blue-600 dark:text-blue-400 bg-blue-600/15 dark:bg-blue-400/15 ring-blue-600/45 dark:ring-blue-400/45",
	compose: "text-orange-400 bg-orange-400/15 ring-orange-400/45",
	database: "text-sky-400 bg-sky-400/15 ring-sky-400/45",
};

export const ServiceBadge = ({
	service,
	className,
}: {
	service: Pick<CanvasService, "type" | "icon">;
	className?: string;
}) => (
	<span
		className={cn(
			"flex size-8 flex-none items-center justify-center ring-1 ring-inset rounded-md",
			service.type === "application" || service.type === "compose"
				? TINT[service.type]
				: TINT.database,
			className,
		)}
	>
		<ServiceTypeIcon
			type={service.type}
			icon={service.icon}
			className={service.type === "kubernetes" ? "size-5" : "size-4"}
		/>
	</span>
);
