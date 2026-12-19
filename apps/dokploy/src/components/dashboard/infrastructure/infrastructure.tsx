import {
	Link,
	Outlet,
	useLocation,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import {
	BoxIcon,
	GlobeIcon,
	LayersIcon,
	Loader2,
	NetworkIcon,
	PlusIcon,
	ServerIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { Button } from "~/components/ui/button";
import { TabIndicator } from "~/components/ui/tab-indicator";
import { useSoloCard } from "~/hooks/use-solo-card";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import {
	INFRA_SECTIONS,
	type InfraSection,
	mergeServers,
	SECTION_LABELS,
	SECTION_PATHS,
	toServerId,
	visibleSections,
} from "./sections";
import { ServerHeader } from "./server-header";
import { ServerList } from "./server-list";

const useActiveSection = () =>
	useLocation({
		select: (location) => {
			const last = location.pathname.split("/").filter(Boolean).at(-1);
			return INFRA_SECTIONS.find((section) => section === last);
		},
	});

export const useInfrastructure = (serverParam: string) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: user } = api.user.get.useQuery();
	const deploy = api.server.withSSHKey.useQuery();
	const build = api.server.buildServers.useQuery();

	const servers = mergeServers(deploy.data, build.data);
	const serverId = toServerId(serverParam);
	const server = servers.find((s) => s.serverId === serverId);
	return {
		isPending: deploy.isPending || build.isPending,
		servers,
		server,
		serverId,
		sections: visibleSections({
			permissions,
			role: user?.role,
			isCloud,
			server,
		}),
	};
};

export const InfrastructureLayout = ({
	serverParam,
}: {
	serverParam: string;
}) => {
	const { isPending, servers, server, serverId, sections } =
		useInfrastructure(serverParam);
	const active = useActiveSection();
	const contentRef = useSoloCard();

	if (isPending) {
		return (
			<div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
				Loading <Loader2 className="size-4 animate-spin" />
			</div>
		);
	}

	return (
		<div className="flex flex-1 flex-wrap max-[900px]:content-start">
			<ServerList servers={servers} selectedId={serverId} section={active} />
			<div className="flex min-w-0 flex-[999_1_640px] flex-col gap-[22px] px-8 pt-7 pb-[72px] max-sm:px-4">
				<ServerHeader serverId={serverId} name={server?.name} />
				<SectionTabs
					sections={sections}
					active={active}
					serverParam={serverParam}
				/>
				<div
					key={`${serverParam}-${active}`}
					ref={contentRef}
					className="app-flat flex min-w-0 flex-col gap-4"
				>
					<Outlet />
				</div>
			</div>
		</div>
	);
};

const SectionTabs = ({
	sections,
	active,
	serverParam,
}: {
	sections: InfraSection[];
	active?: InfraSection;
	serverParam: string;
}) => {
	const navRef = useRef<HTMLElement>(null);

	useEffect(() => {
		const nav = navRef.current;
		const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
		if (!nav || !current) return;
		nav.scrollLeft =
			current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
	}, [active]);

	return (
		<nav
			ref={navRef}
			aria-label="Server sections"
			className="no-scrollbar relative flex gap-0.5 overflow-x-auto border-b border-border"
		>
			{sections.map((section) => (
				<Link
					key={section}
					to={SECTION_PATHS[section]}
					params={{ serverId: serverParam }}
					aria-current={section === active ? "page" : undefined}
					className={cn(
						"flex h-11 flex-none items-center px-3 font-sans text-xs uppercase tracking-[0.08em] text-muted-foreground transition-colors hover:text-foreground",
						section === active &&
							"text-foreground shadow-[inset_0_-1px_0_var(--foreground)]",
					)}
				>
					{SECTION_LABELS[section]}
				</Link>
			))}
			<TabIndicator />
		</nav>
	);
};

export const NoSectionAccess = () => (
	<p className="text-sm text-muted-foreground">
		Your role has no access to this server.
	</p>
);

export const NoInfrastructureAccess = () => (
	<div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
		You don't have access to infrastructure in this organization.
	</div>
);

export const NoServers = () => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const navigate = useNavigate();
	const { addServer } = useSearch({ from: "/_app/infrastructure/" });
	const [isAddOpen, setIsAddOpen] = useState(!!addServer);
	const handleAddOpenChange = (open: boolean) => {
		setIsAddOpen(open);
		if (!open && addServer) {
			navigate({ to: "/infrastructure", search: {}, replace: true });
		}
	};
	return (
		<div className="flex flex-1 items-center justify-center p-8">
			<div className="flex w-full max-w-md flex-col items-center gap-5 text-center">
				<div className="relative isolate flex size-14 items-center justify-center rounded-xl border border-border bg-card shadow-sm">
					<div className="absolute inset-x-2 -bottom-1.5 -z-10 h-full rounded-xl border border-border bg-card/60" />
					<ServerIcon className="size-6 text-muted-foreground" />
					<span className="absolute -top-1 -right-1 size-2.5 rounded-full border-2 border-background bg-muted-foreground/70" />
				</div>
				<div className="flex flex-col gap-1.5">
					<span className="text-base font-semibold">No servers yet</span>
					<span className="text-[13px] leading-relaxed text-muted-foreground">
						Connect a remote server to manage it from here.
					</span>
				</div>
				<div className="flex flex-wrap justify-center gap-1.5">
					{[
						{ icon: BoxIcon, label: "Containers" },
						{ icon: LayersIcon, label: "Swarm" },
						{ icon: NetworkIcon, label: "Networks" },
						{ icon: GlobeIcon, label: "Traefik" },
					].map(({ icon: Icon, label }) => (
						<span
							key={label}
							className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground"
						>
							<Icon className="size-3.5" />
							{label}
						</span>
					))}
				</div>
				{permissions?.server.create && (
					<>
						<Button onClick={() => setIsAddOpen(true)}>
							<PlusIcon className="size-4" />
							Add Server
						</Button>
						<HandleServers
							open={isAddOpen}
							onOpenChange={handleAddOpenChange}
						/>
					</>
				)}
			</div>
		</div>
	);
};
