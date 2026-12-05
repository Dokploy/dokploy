import copy from "copy-to-clipboard";
import { LinkIcon, Maximize2Icon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { ServiceActions } from "./service-actions";
import { ServiceBadge } from "./service-badge";
import { ServiceDetails } from "./service-details";
import { ServiceStatus } from "./service-status";
import {
	type CanvasService,
	type ServiceSection,
	serviceKind,
} from "./services";

interface Props {
	service: CanvasService;
	sections: ServiceSection[];
	tab?: string;
	appName?: string;
	serverId?: string | null;
	composeType?: "stack" | "docker-compose";
	manage?: ReactNode;
	onTab: (tab: string) => void;
	onClose: () => void;
}

export const ServicePanel = ({
	service,
	sections: allSections,
	tab,
	appName,
	serverId,
	composeType,
	manage,
	onTab,
	onClose,
}: Props) => {
	const sections = allSections.filter((section) => !section.hidden);
	const compact = sections.filter((section) => section.compact);
	const requested = sections.find((section) => section.id === tab);
	const [expanded, setExpanded] = useState(false);

	if (expanded || !compact[0] || (requested && !requested.compact)) {
		return (
			<ServiceDetails
				service={service}
				sections={sections}
				active={requested ?? sections[0]!}
				appName={appName}
				manage={manage}
				onTab={(id) => {
					setExpanded(true);
					onTab(id);
				}}
				onClose={onClose}
				onCollapse={() => {
					setExpanded(false);
					if (compact[0] && requested && !requested.compact) {
						onTab(compact[0].id);
					}
				}}
			/>
		);
	}

	const active = requested ?? compact[0];

	return (
		<aside
			aria-label="Service details"
			className="flex w-[clamp(560px,50vw,860px)] flex-none flex-col overflow-y-auto border-l border-v2-line bg-v2-surface-2 max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-full"
		>
			<div className="flex flex-col gap-4 px-[22px] pt-[22px] max-md:px-4">
				<div className="flex items-center gap-3">
					<ServiceBadge service={service} className="size-10" />
					<div className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="truncate text-xl font-semibold tracking-[-0.02em]">
							{service.name}
						</span>
						<span className="text-[13px] text-v2-muted">
							{serviceKind(service.type)}
						</span>
					</div>
					<ServiceStatus
						status={service.status}
						className="h-[26px] bg-v2-hover px-2.5 text-xs ring-1 ring-inset ring-v2-border max-sm:hidden"
					/>
					<Button
						variant="outline"
						size="icon"
						aria-label="Copy link to this panel"
						onClick={() => {
							copy(window.location.href);
							toast.success("Link copied");
						}}
					>
						<LinkIcon className="size-3.5" />
					</Button>
					<Button
						variant="outline"
						size="icon"
						aria-label="Expand panel"
						onClick={() => setExpanded(true)}
					>
						<Maximize2Icon className="size-3.5" />
					</Button>
					<Button
						variant="outline"
						size="icon"
						aria-label="Close panel"
						onClick={onClose}
					>
						<XIcon className="size-3.5" />
					</Button>
				</div>
				<div className="flex flex-col gap-1.5 font-mono-v2 text-xs text-v2-muted">
					<span className="flex flex-wrap items-center gap-2">
						{appName && <span className="text-v2-faint">{appName}</span>}
						<span className="flex h-[22px] items-center border border-v2-border px-[7px] text-[11px]">
							{service.serverName ?? "Dokploy server"}
						</span>
					</span>
					{service.description && <span>{service.description}</span>}
				</div>
				<ServiceActions
					service={service}
					appName={appName}
					serverId={serverId}
					composeType={composeType}
					onOpenAll={() => setExpanded(true)}
				/>
				<div
					role="tablist"
					aria-label="Service panel"
					className="flex gap-0.5 overflow-x-auto border-b border-v2-line"
				>
					{compact.map((section) => (
						<button
							key={section.id}
							type="button"
							role="tab"
							aria-selected={section.id === active.id}
							onClick={() => onTab(section.id)}
							className="v2-label h-10 flex-none px-2.5 hover:text-v2-text aria-selected:text-v2-text aria-selected:shadow-[inset_0_-1px_0_var(--v2-text)]"
						>
							{section.label}
						</button>
					))}
				</div>
			</div>
			<div
				role="tabpanel"
				className="flex flex-col gap-2 px-[22px] pt-4 pb-6 max-md:px-4"
			>
				{active.content}
			</div>
		</aside>
	);
};
