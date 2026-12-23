import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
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
	service: Pick<CanvasService, "type"> &
		Partial<Pick<CanvasService, "id" | "icon" | "autoIconHash">>;
	className?: string;
}) => {
	const serviceType =
		service.type === "application" || service.type === "compose"
			? service.type
			: null;
	const version = service.autoIconHash ?? undefined;
	// environment.one only carries a hash so its 5s poll stays small; the
	// icon itself is fetched once per version.
	const { data: autoIcon } = api.project.serviceIcon.useQuery(
		{
			serviceId: service.id ?? "",
			serviceType: serviceType ?? "application",
			version,
		},
		{
			enabled: !!service.id && !!serviceType && !!version,
			staleTime: Number.POSITIVE_INFINITY,
			placeholderData: (previous) => previous,
			retry: false,
		},
	);
	return (
		<span
			className={cn(
				"flex size-8 flex-none items-center justify-center ring-1 ring-inset rounded-md",
				serviceType ? TINT[serviceType] : TINT.database,
				className,
			)}
		>
			<ServiceTypeIcon
				type={service.type}
				icon={service.icon}
				autoIcon={version ? autoIcon : null}
				className="size-4"
			/>
		</span>
	);
};
