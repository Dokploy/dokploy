import { Link, useSearch } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { SECTIONS, SectionContent, type SectionId } from "./section-content";
import { ServerHeader } from "./server-header";
import { ServerList } from "./server-list";

export const Infrastructure = () => {
	const search = useSearch({ from: "/v2/infrastructure" });
	const { data: permissions, isPending: isPendingPermissions } =
		api.user.getPermissions.useQuery();
	const { data: isCloud, isPending: isPendingCloud } =
		api.settings.isCloud.useQuery();
	const canReadServers = !!permissions?.server.read;
	const { data: allServers, isPending: isPendingAll } = api.server.all.useQuery(
		undefined,
		{ enabled: canReadServers },
	);
	// Docker-backed sections only work on deploy servers with an SSH key, which is what this returns.
	const { data: deployServers, isPending: isPendingDeploy } =
		api.server.withSSHKey.useQuery();
	const { data: localIp } = api.settings.getIp.useQuery(undefined, {
		enabled: isCloud === false,
	});

	if (
		isPendingPermissions ||
		isPendingCloud ||
		isPendingDeploy ||
		(canReadServers && isPendingAll)
	) {
		return (
			<div className="flex flex-1 items-center justify-center gap-2 text-sm text-v2-muted">
				Loading... <Loader2 className="size-4 animate-spin" />
			</div>
		);
	}

	const servers = (canReadServers ? allServers : deployServers) ?? [];

	if (isCloud && servers.length === 0) {
		return (
			<div className="flex flex-1 items-center justify-center p-8">
				<div className="flex max-w-xl flex-col items-start gap-3 border border-dashed border-v2-border p-8">
					<span className="text-[15px] font-semibold">No servers yet</span>
					<span className="text-[13px] leading-relaxed text-v2-muted">
						Infrastructure works on your remote servers.{" "}
						{permissions?.server.create
							? "Add your first server to start managing it from here."
							: "Ask an administrator to add a server to your organization."}
					</span>
					{permissions?.server.create && (
						<HandleServers>
							<Button variant="outline">Add Server</Button>
						</HandleServers>
					)}
				</div>
			</div>
		);
	}

	const selected =
		servers.find((s) => s.serverId === search.serverId) ??
		(isCloud ? servers[0] : undefined);
	const serverId = selected?.serverId;
	const server = allServers?.find((s) => s.serverId === serverId);
	const isLocal = !serverId;
	const canUseDocker =
		isLocal || !!deployServers?.some((s) => s.serverId === serverId);

	const visible: Record<SectionId, boolean> = {
		overview: true,
		monitoring:
			isLocal &&
			!isCloud &&
			!!permissions?.monitoring.read &&
			!!permissions?.docker.read,
		containers: canUseDocker && !!permissions?.docker.read,
		swarm: canUseDocker && !!permissions?.docker.read,
		networks: canUseDocker && !!permissions?.docker.read,
		traefik: canUseDocker && !!permissions?.traefikFiles.read,
		requests: isLocal && !isCloud && !!permissions?.docker.read,
		sandboxes: canUseDocker && !!permissions?.sandbox.read,
	};
	const sections = SECTIONS.filter((s) => visible[s.id]);
	const section =
		sections.find((s) => s.id === search.section)?.id ?? "overview";

	const name = selected?.name ?? "Dokploy Server";
	const spec = server
		? `${server.username}@${server.ipAddress}:${server.port} · ${server.serverType}`
		: (selected?.ipAddress ?? [localIp, "Local"].filter(Boolean).join(" · "));

	return (
		<div className="flex min-w-0 flex-1 flex-wrap">
			<ServerList
				servers={servers}
				selectedId={serverId}
				showLocal={!isCloud}
				localIp={localIp}
				canCreate={!!permissions?.server.create}
			/>
			<div className="box-border flex min-w-0 flex-[999_1_640px] flex-col gap-[22px] px-8 pt-7 pb-[72px] max-sm:px-4">
				<ServerHeader
					name={name}
					spec={spec}
					server={server}
					isLocal={isLocal}
				/>
				<div
					role="tablist"
					aria-label="Server sections"
					className="flex gap-0.5 overflow-x-auto border-b border-v2-line"
				>
					{sections.map((s) => (
						<Link
							key={s.id}
							to="/v2/infrastructure"
							search={{
								serverId,
								section: s.id === "overview" ? undefined : s.id,
							}}
							role="tab"
							aria-selected={s.id === section}
							className={cn(
								"flex h-11 flex-none items-center px-3 font-mono-v2 text-xs tracking-[.08em] text-v2-muted uppercase transition-colors hover:text-v2-text",
								s.id === section &&
									"text-v2-text shadow-[inset_0_-1px_0_#fafafa]",
							)}
						>
							{s.label}
						</Link>
					))}
				</div>
				<div key={`${serverId ?? "local"}-${section}`} className="v2-fade-up">
					<SectionContent
						section={section}
						serverId={serverId}
						server={server}
					/>
				</div>
			</div>
		</div>
	);
};
