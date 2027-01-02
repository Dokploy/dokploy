import { UploadCloud } from "lucide-react";
import type { ComponentType } from "react";
import {
	AzureDevopsIcon,
	BitbucketIcon,
	DockerIcon,
	GiteaIcon,
	GithubIcon,
	GitIcon,
	GitlabIcon,
} from "~/components/icons/data-tools-icons";
import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { cn } from "~/lib/utils";
import type { CanvasService } from "./services";

const SOURCE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
	github: GithubIcon,
	gitlab: GitlabIcon,
	bitbucket: BitbucketIcon,
	gitea: GiteaIcon,
	"azure-devops": AzureDevopsIcon,
	git: GitIcon,
	docker: DockerIcon,
	drop: UploadCloud,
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
			"flex size-8 flex-none items-center justify-center rounded-md border border-input bg-muted",
			className,
		)}
	>
		<ServiceIcon service={service} className="size-4" />
	</span>
);
