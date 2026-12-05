import { Minimize2Icon, Trash2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { ServiceBadge } from "./service-badge";
import { ServiceStatus } from "./service-status";
import type { CanvasService, ServiceSection } from "./services";

interface Props {
	service: CanvasService;
	sections: ServiceSection[];
	active: ServiceSection;
	appName?: string;
	manage?: ReactNode;
	onTab: (tab: string) => void;
	onCollapse: () => void;
	onClose: () => void;
}

const GROUPS = ["Run", "Configure", "Automate"] as const;

export const ServiceDetails = ({
	service,
	sections,
	active,
	appName,
	manage,
	onTab,
	onCollapse,
	onClose,
}: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();

	const remove = async () => {
		await runServiceAction("delete", service)
			?.then(() => {
				toast.success(`${service.name} deleted`);
				onClose();
			})
			.catch((error: Error) => toast.error(error.message));
		await utils.environment.one.invalidate();
	};

	return (
		<>
			<button
				type="button"
				aria-label="Collapse panel"
				onClick={onCollapse}
				className="absolute inset-0 z-10 bg-black/50"
			/>
			<aside
				aria-label="Service settings"
				className="absolute inset-y-0 right-0 z-20 flex w-[min(76%,1180px)] flex-col border-l border-v2-line bg-v2-surface-2 shadow-[-24px_0_60px_rgba(0,0,0,0.6)] max-lg:w-full"
			>
				<div className="flex flex-wrap items-center gap-3 border-b border-v2-line px-[22px] py-[18px] max-md:p-4">
					<ServiceBadge service={service} className="size-10" />
					<div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1">
						<div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
							<span className="text-[22px] font-semibold tracking-[-0.02em]">
								{service.name}
							</span>
							<ServiceStatus
								status={service.status}
								className="h-6 bg-v2-hover px-2 text-xs ring-1 ring-inset ring-v2-border"
							/>
							<span className="flex h-6 items-center border border-v2-border px-2 font-mono-v2 text-[11px] text-v2-muted">
								{service.serverName ?? "Dokploy server"}
							</span>
						</div>
						{service.description && (
							<span className="text-[13px] text-v2-muted">
								{service.description}
							</span>
						)}
						{appName && (
							<span className="font-mono-v2 text-[11px] text-v2-faint">
								appName · {appName}
							</span>
						)}
					</div>
					<div className="flex items-center gap-1">
						{manage}
						{permissions?.service.delete && (
							<DialogAction
								title={`Delete ${service.name}?`}
								description="The service and its containers will be removed. This cannot be undone."
								onClick={remove}
							>
								<Button variant="ghost" size="icon" aria-label="Delete service">
									<Trash2Icon className="size-4 text-v2-err" />
								</Button>
							</DialogAction>
						)}
						<Button
							variant="outline"
							size="icon"
							aria-label="Collapse panel"
							onClick={onCollapse}
						>
							<Minimize2Icon className="size-3.5" />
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
				</div>
				<div className="flex min-h-0 flex-1 max-md:flex-col">
					<nav
						aria-label="Service sections"
						className="flex w-[210px] flex-none flex-col gap-4 overflow-auto border-r border-v2-line px-2.5 py-4 max-md:w-full max-md:flex-row max-md:border-r-0 max-md:border-b max-md:py-2"
					>
						{GROUPS.map((group) => (
							<div key={group} className="flex flex-col gap-px max-md:flex-row">
								<span className="v2-label px-2.5 pb-1.5 text-v2-faint max-md:hidden">
									{group}
								</span>
								{sections
									.filter((section) => section.group === group)
									.map((section) => (
										<button
											key={section.id}
											type="button"
											aria-current={
												section.id === active.id ? "page" : undefined
											}
											onClick={() => onTab(section.id)}
											className="flex h-8 flex-none items-center px-2.5 text-left text-sm whitespace-nowrap text-v2-muted hover:bg-v2-hover/60 hover:text-v2-text aria-[current=page]:bg-v2-hover aria-[current=page]:text-v2-text aria-[current=page]:shadow-[inset_2px_0_0_var(--v2-text)]"
										>
											{section.label}
										</button>
									))}
							</div>
						))}
					</nav>
					<div className="min-w-0 flex-1 overflow-auto">
						<div
							key={active.id}
							className="v2-fade-up flex max-w-[980px] flex-col gap-6 px-7 pt-6 pb-16 max-md:p-4"
						>
							<div className="flex flex-col gap-1.5">
								<h2 className="text-2xl font-medium tracking-[-0.03em]">
									{active.label}
								</h2>
								<span className="font-mono-v2 text-[11px] text-v2-faint">
									?service={service.id}&tab={active.id}
								</span>
							</div>
							{active.content}
						</div>
					</div>
				</div>
			</aside>
		</>
	);
};
