import { getRouteApi } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import { Link2, Maximize2, Minimize2, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { ServiceActions } from "./service-actions";
import { ServiceBadge } from "./service-badge";
import { ServiceStatus } from "./service-status";
import type { CanvasService } from "./services";

export interface Section {
	id: string;
	label: string;
	group: "Run" | "Configure" | "Automate";
	content: ReactNode;
	hidden?: boolean;
}

interface Props {
	service: CanvasService;
	appName?: string;
	description?: string | null;
	sections: Section[];
	compact: string[];
	menu?: ReactNode;
}

const route = getRouteApi("/_v2/project/$projectId");

export const ServicePanel = ({
	service,
	appName,
	description,
	sections,
	compact,
	menu,
}: Props) => {
	const { tab } = route.useSearch();
	const navigate = route.useNavigate();
	const visible = sections.filter((s) => !s.hidden);
	const compactTabs = compact.flatMap((id) =>
		visible.filter((s) => s.id === id),
	);
	const [expanded, setExpanded] = useState(
		() => !!tab && !compact.includes(tab),
	);
	const list = expanded ? visible : compactTabs;
	const current = list.find((s) => s.id === tab) ?? list[0];

	const setTab = (id?: string) =>
		navigate({ search: (prev) => ({ ...prev, tab: id }), replace: true });
	const close = () =>
		navigate({
			search: (prev) => ({ ...prev, service: undefined, tab: undefined }),
		});
	const toggleExpanded = () => {
		if (expanded && tab && !compact.includes(tab)) setTab(undefined);
		setExpanded(!expanded);
	};

	const header = (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-3">
				<ServiceBadge service={service} className="size-10" />
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="truncate text-xl font-semibold tracking-[-0.02em]">
						{service.name}
					</span>
					<span className="text-[13px] text-v2-muted">
						{SERVICE_TYPE_OPTIONS.find((o) => o.value === service.type)?.label}
					</span>
				</div>
				<ServiceStatus
					status={service.status}
					className="h-[26px] bg-v2-hover px-2.5 text-xs ring-1 ring-v2-border ring-inset max-md:order-last rounded-md"
				/>
				{expanded && <div className="max-md:order-last">{menu}</div>}
				<Button
					variant="outline"
					size="icon-sm"
					className="size-8 text-v2-muted"
					aria-label="Copy link to this panel"
					onClick={() => {
						copy(window.location.href);
						toast.success("Link copied");
					}}
				>
					<Link2 className="size-3.5" />
				</Button>
				<Button
					variant="outline"
					size="icon-sm"
					className="size-8 text-v2-muted"
					aria-label={expanded ? "Collapse panel" : "Expand panel"}
					onClick={toggleExpanded}
				>
					{expanded ? (
						<Minimize2 className="size-3.5" />
					) : (
						<Maximize2 className="size-3.5" />
					)}
				</Button>
				<Button
					variant="outline"
					size="icon-sm"
					className="size-8 text-v2-muted"
					aria-label="Close panel"
					onClick={close}
				>
					<X className="size-3.5" />
				</Button>
			</div>
			<div className="flex flex-col gap-1.5 font-mono-v2 text-xs text-v2-muted">
				<span className="flex flex-wrap items-center gap-2">
					<span className="text-v2-faint">{appName}</span>
					<span className="inline-flex h-[22px] items-center border border-v2-border px-1.5 text-[11px] rounded-md">
						{service.serverName ?? "Dokploy server"}
					</span>
				</span>
				{description && <span className="font-sans">{description}</span>}
			</div>
			<ServiceActions
				service={service}
				onOpenAll={
					expanded
						? undefined
						: () => {
								setExpanded(true);
								setTab("general");
							}
				}
			/>
		</div>
	);

	if (!expanded) {
		return (
			<aside
				aria-label="Service details"
				onKeyDown={(e) => e.key === "Escape" && close()}
				className="v2-fade-up flex w-[clamp(560px,50vw,860px)] flex-none flex-col overflow-y-auto border-l max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-full border-v2-line bg-v2-surface-2"
			>
				<div className="flex flex-col gap-4 px-[22px] pt-[22px]">
					{header}
					<div
						role="tablist"
						className="flex gap-0.5 overflow-x-auto border-b border-v2-line"
					>
						{compactTabs.map((s) => (
							<button
								key={s.id}
								type="button"
								role="tab"
								aria-selected={s.id === current?.id}
								onClick={() => setTab(s.id)}
								className="v2-label h-10 flex-none px-2.5 hover:text-v2-text aria-selected:text-v2-text aria-selected:shadow-[inset_0_-1px_0_var(--v2-text)]"
							>
								{s.label}
							</button>
						))}
					</div>
				</div>
				<div
					key={current?.id}
					className="flex flex-col gap-4 px-[22px] pt-4 pb-6"
				>
					{current?.content}
				</div>
			</aside>
		);
	}

	return (
		<>
			<div
				aria-hidden
				className="absolute inset-0 z-10 bg-black/60"
				onClick={toggleExpanded}
			/>
			<aside
				aria-label="Service details"
				onKeyDown={(e) => e.key === "Escape" && toggleExpanded()}
				className="v2-fade-up absolute inset-y-0 right-0 z-20 flex w-[min(76%,1180px)] flex-col border-l border-v2-line bg-v2-surface-2 shadow-[-24px_0_60px_rgba(0,0,0,0.6)] max-lg:w-full"
			>
				<div className="px-7 py-6 max-md:p-4">{header}</div>
				<div className="flex min-h-0 flex-1 border-t border-v2-line max-md:flex-col">
					<nav
						aria-label="Service sections"
						className="flex w-[210px] flex-none flex-col gap-4 overflow-auto border-r border-v2-line px-2.5 py-4 max-md:w-full max-md:flex-row max-md:border-r-0 max-md:border-b max-md:py-2"
					>
						{(["Run", "Configure", "Automate"] as const).map((group) => (
							<div
								key={group}
								className="flex flex-col gap-0.5 max-md:flex-row max-md:items-center"
							>
								<span className="v2-label px-2.5 pb-1.5 max-md:pb-0">
									{group}
								</span>
								{visible
									.filter((s) => s.group === group)
									.map((s) => (
										<button
											key={s.id}
											type="button"
											aria-current={s.id === current?.id ? "page" : undefined}
											onClick={() => setTab(s.id)}
											className={cn(
												"h-8 flex-none px-2.5 text-left text-[13px] whitespace-nowrap text-v2-muted transition-colors hover:bg-[#0f0f0f] hover:text-v2-text",
												"aria-[current=page]:bg-v2-hover aria-[current=page]:text-v2-text aria-[current=page]:shadow-[inset_2px_0_0_var(--v2-text)]",
											)}
										>
											{s.label}
										</button>
									))}
							</div>
						))}
					</nav>
					<div
						key={current?.id}
						className="v2-fade-up flex min-w-0 flex-1 flex-col gap-4 overflow-auto p-7 max-md:p-4"
					>
						<h2 className="text-2xl font-medium tracking-[-0.02em]">
							{current?.label}
						</h2>
						{current?.content}
					</div>
				</div>
			</aside>
		</>
	);
};
