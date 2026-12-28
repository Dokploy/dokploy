import type { ComponentType } from "react";
import {
	BitbucketIcon,
	DockerIcon,
	GiteaIcon,
	GithubIcon,
	GitlabIcon,
} from "~/components/icons/data-tools-icons";
import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { cn } from "~/lib/utils";
import type { CanvasService } from "./services";

const TINT = {
	application:
		"text-blue-600 dark:text-blue-400 bg-blue-600/15 dark:bg-blue-400/15 ring-blue-600/45 dark:ring-blue-400/45",
	compose: "text-orange-400 bg-orange-400/15 ring-orange-400/45",
	database: "text-sky-400 bg-sky-400/15 ring-sky-400/45",
};

const SOURCE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
	github: GithubIcon,
	gitlab: GitlabIcon,
	bitbucket: BitbucketIcon,
	gitea: GiteaIcon,
	docker: DockerIcon,
};

export const ServiceIcon = ({
	service,
	className,
}: {
	service: Pick<CanvasService, "type" | "icon" | "source">;
	className?: string;
}) => {
	const SourceIcon = SOURCE_ICONS[service.source ?? ""];
	return SourceIcon && !service.icon ? (
		<SourceIcon className={className} />
	) : (
		<ServiceTypeIcon
			type={service.type}
			icon={service.icon}
			className={className}
		/>
	);
};

export const ServiceBadge = ({
	service,
	className,
}: {
	service: Pick<CanvasService, "type" | "icon" | "source">;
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
		<ServiceIcon service={service} className="size-4" />
	</span>
);
