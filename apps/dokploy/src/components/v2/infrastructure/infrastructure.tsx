import { Link } from "@tanstack/react-router";
import { Loader2, PlusIcon } from "lucide-react";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useSoloCard } from "../use-solo-card";
import { SectionContent } from "./section-content";
import { ServerHeader } from "./server-header";
import { ServerList } from "./server-list";

export const INFRA_SECTIONS = [
	"monitoring",
	"docker",
	"networks",
	"traefik",
	"security",
	"requests",
	"sandboxes",
] as const;

export type InfraSection = (typeof INFRA_SECTIONS)[number];

interface Props {
	serverId?: string;
	section?: InfraSection;
}

export const Infrastructure = ({ serverId: requestedId, section }: Props) => {
	const { data: servers, isPending } = api.server.withSSHKey.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const contentRef = useSoloCard();

	if (isPending) {
		return (
			<div className="flex flex-1 items-center justify-center gap-2 text-sm text-v2-muted">
				Loading <Loader2 className="size-4 animate-spin" />
			</div>
		);
	}

	// Cloud has no local Dokploy server, so it falls back to the first remote server
	const server =
		servers?.find((s) => s.serverId === requestedId) ??
		(isCloud ? servers?.[0] : undefined);
	const serverId = server?.serverId;
	const isLocal = !server;

	if (isCloud && !server) {
		return (
			<div className="flex flex-1 items-center justify-center p-8">
				<div className="flex max-w-xl flex-col items-start gap-3 border border-dashed border-v2-border p-8 rounded-lg">
					<span className="text-[15px] font-semibold">No servers yet</span>
					<span className="text-[13px] leading-relaxed text-v2-muted">
						Infrastructure works on your remote servers. Add your first server
						to manage its containers, swarm, networks and Traefik from here.
					</span>
					{permissions?.server.create && (
						<HandleServers>
							<Button variant="outline">
								<PlusIcon className="size-4" />
								Add Server
							</Button>
						</HandleServers>
					)}
				</div>
			</div>
		);
	}

	const canReadDocker = !!permissions?.docker.read;
	const sections: { id: InfraSection; label: string; visible: boolean }[] = [
		{
			id: "monitoring",
			label: "Monitoring",
			// Server-wide metrics also require docker.read (checkAgentMetricsAccess).
			visible: !!permissions?.monitoring.read && canReadDocker,
		},
		{ id: "docker", label: "Docker", visible: canReadDocker },
		{ id: "networks", label: "Networks", visible: canReadDocker },
		{
			id: "traefik",
			label: "Traefik",
			visible: !!permissions?.traefikFiles.read,
		},
		{
			id: "security",
			label: "Security",
			visible: !isLocal && !!permissions?.server.read,
		},
		{
			id: "requests",
			label: "Requests",
			visible: isLocal && !isCloud && canReadDocker,
		},
		{
			id: "sandboxes",
			label: "Sandboxes",
			visible: !!permissions?.sandbox.read,
		},
	];
	const visibleSections = sections.filter((s) => s.visible);
	const active =
		visibleSections.find((s) => s.id === section)?.id ?? visibleSections[0]?.id;

	if (!active && !servers?.length) {
		return (
			<div className="flex flex-1 items-center justify-center p-8 text-sm text-v2-muted">
				You don't have access to infrastructure in this organization.
			</div>
		);
	}

	return (
		<div className="flex flex-1 flex-wrap">
			<ServerList
				servers={servers ?? []}
				selectedId={serverId}
				section={section}
			/>
			<div className="flex min-w-0 flex-[999_1_640px] flex-col gap-[22px] px-8 pt-7 pb-[72px] max-sm:px-4">
				<ServerHeader serverId={serverId} name={server?.name} />
				<nav
					aria-label="Server sections"
					className="flex gap-0.5 overflow-x-auto border-b border-v2-line"
				>
					{visibleSections.map((s) => (
						<Link
							key={s.id}
							to="/infrastructure/{-$serverId}"
							params={{ serverId }}
							search={{
								section: s.id === visibleSections[0]?.id ? undefined : s.id,
							}}
							aria-current={s.id === active ? "page" : undefined}
							className={cn(
								"flex h-11 flex-none items-center px-3 font-mono-v2 text-xs uppercase tracking-[0.08em] text-v2-muted transition-colors hover:text-v2-text",
								s.id === active &&
									"text-v2-text shadow-[inset_0_-1px_0_var(--v2-text)]",
							)}
						>
							{s.label}
						</Link>
					))}
				</nav>
				<div
					key={`${serverId ?? "local"}-${active}`}
					ref={contentRef}
					className="v2-flat flex min-w-0 flex-col gap-4"
				>
					{active ? (
						<SectionContent section={active} serverId={serverId} />
					) : (
						<p className="text-sm text-v2-muted">
							Your role has no access to this server.
						</p>
					)}
				</div>
			</div>
		</div>
	);
};
