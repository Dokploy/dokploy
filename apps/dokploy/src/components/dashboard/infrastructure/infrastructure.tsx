import {
	Link,
	Outlet,
	useLocation,
	useNavigate,
	useRouterState,
	useSearch,
} from "@tanstack/react-router";
import {
	BoxIcon,
	GlobeIcon,
	LayersIcon,
	LayoutGrid,
	List,
	Loader2,
	NetworkIcon,
	PlusIcon,
	ServerIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
	closeTopStackedPanel,
	StackedPanelHost,
} from "~/components/dashboard/application/deployments/show-deployment";
import { HandleServers } from "~/components/dashboard/settings/servers/handle-servers";
import { centerInTabBar, TAB_BAR, tabItem } from "~/components/shared/tab-bar";
import { ViewToggle } from "~/components/shared/view-toggle";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, focusPopup } from "~/components/ui/dialog";
import { useSoloCard } from "~/hooks/use-solo-card";
import {
	readInfrastructureView,
	saveInfrastructureView,
} from "~/lib/infrastructure-view";
import { api } from "~/utils/api";
import {
	INFRA_SECTIONS,
	type InfraSection,
	LOCAL_SERVER,
	mergeServers,
	SECTION_LABELS,
	SECTION_PATHS,
	toServerId,
	visibleSections,
} from "./sections";
import { ServerCard } from "./server-card";
import { ServerHeader } from "./server-header";
import { ServerList } from "./server-list";

const VIEWS = [
	{ id: "grid", label: "Grid", icon: LayoutGrid },
	{ id: "list", label: "List", icon: List },
] as const;

const sectionOf = (pathname: string) => {
	const last = pathname.split("/").filter(Boolean).at(-1);
	return INFRA_SECTIONS.find((section) => section === last);
};

const useActiveSection = () =>
	useLocation({
		select: (location) => sectionOf(location.pathname),
	});

const useInfrastructure = (serverParam: string) => {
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

export const InfrastructurePage = () => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { servers } = useInfrastructure(LOCAL_SERVER);
	const [view, setView] = useState(readInfrastructureView);
	const { isAddOpen, setIsAddOpen } = useAddServer();

	if (
		permissions &&
		!permissions.docker.read &&
		!permissions.traefikFiles.read &&
		!permissions.server.read &&
		!permissions.sandbox.read
	) {
		return (
			<div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
				You don't have access to infrastructure in this organization.
			</div>
		);
	}
	if (isCloud && servers.length === 0) return <NoServers />;

	return (
		<div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 pt-6 pb-10 sm:px-6">
			<div className="flex min-h-8 flex-wrap items-center justify-between gap-4">
				<h1 className="text-xl font-semibold tracking-[-0.01em]">
					Infrastructure
				</h1>
				<div className="flex items-center gap-3">
					<ViewToggle
						label="Servers view"
						views={VIEWS}
						value={view}
						onChange={(next) => {
							setView(next);
							saveInfrastructureView(next);
						}}
					/>
					{permissions?.server.create && (
						<>
							<Button onClick={() => setIsAddOpen(true)}>
								<PlusIcon className="size-4" />
								Add Server
							</Button>
							<HandleServers open={isAddOpen} onOpenChange={setIsAddOpen} />
						</>
					)}
				</div>
			</div>
			{view === "list" ? (
				<section aria-label="Servers">
					<ServerList servers={servers} showLocal={!isCloud} />
				</section>
			) : (
				<section
					aria-label="Servers"
					className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 min-[1700px]:grid-cols-4"
				>
					{!isCloud && <ServerCard />}
					{servers.map((server) => (
						<ServerCard key={server.serverId} server={server} />
					))}
				</section>
			)}
			<Outlet />
		</div>
	);
};

/** The path of the page on screen. useLocation is already ahead of it while the next page loads. */
const useRenderedPathname = () =>
	useRouterState({ select: (state) => state.matches.at(-1)?.pathname ?? "" });

export const ServerDialog = ({ serverParam }: { serverParam: string }) => {
	const { isPending, server, serverId, sections } =
		useInfrastructure(serverParam);
	const isMissing = !isPending && !!serverId && !server;
	const active = useActiveSection();
	const contentRef = useSoloCard();
	const navigate = useNavigate();
	const [closing, setClosing] = useState(false);
	const [content, setContent] = useState<HTMLDivElement | null>(null);
	useEffect(() => {
		if (isMissing) navigate({ to: "/infrastructure", replace: true });
	}, [isMissing, navigate]);
	const shown = sectionOf(useRenderedPathname());

	return (
		<Dialog
			open={!closing}
			onOpenChange={(open) => {
				if (!open) setClosing(true);
			}}
		>
			<DialogContent
				ref={setContent}
				showCloseButton={false}
				aria-describedby={undefined}
				className="h-[90dvh] gap-0 overflow-hidden bg-background p-0 sm:max-w-[min(1200px,calc(100%-3rem))]"
				onOpenAutoFocus={focusPopup}
				// Runs once the closing animation is over; leaving the route earlier would cut it off.
				onCloseAutoFocus={() => {
					if (closing) navigate({ to: "/infrastructure", resetScroll: false });
				}}
				onPointerDownOutside={(e) => {
					if (closeTopStackedPanel()) e.preventDefault();
				}}
				onEscapeKeyDown={(e) => {
					// Escape in a filter or the Traefik file editor should not throw away what was typed, and a stacked panel closes itself.
					if (
						(e.target as HTMLElement).closest(
							"input, textarea, [contenteditable=true], [data-stacked-panel]",
						)
					) {
						e.preventDefault();
					}
				}}
			>
				<div className="flex flex-none flex-col gap-4 px-4 pt-5 pb-4 sm:px-6">
					<ServerHeader serverId={serverId} name={server?.name} />
					{sections.length > 0 && (
						<SectionTabs
							sections={sections}
							active={active}
							serverParam={serverParam}
						/>
					)}
				</div>
				<div
					key={`${serverParam}-${shown}`}
					className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 sm:px-6"
				>
					{isPending ? (
						<div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
							Loading <Loader2 className="size-4 animate-spin" />
						</div>
					) : (
						<div
							ref={contentRef}
							className="app-flat flex min-w-0 flex-col gap-4"
						>
							<StackedPanelHost.Provider value={content}>
								<Outlet />
							</StackedPanelHost.Provider>
						</div>
					)}
				</div>
			</DialogContent>
		</Dialog>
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
	return (
		<nav aria-label="Server sections" className={TAB_BAR}>
			{sections.map((section) => (
				<Link
					key={section}
					to={SECTION_PATHS[section]}
					params={{ serverId: serverParam }}
					// Replaced so Back closes the popup instead of walking through its tabs.
					replace
					resetScroll={false}
					aria-current={section === active ? "page" : undefined}
					ref={section === active ? centerInTabBar : undefined}
					className={tabItem(section === active)}
				>
					{SECTION_LABELS[section]}
				</Link>
			))}
		</nav>
	);
};

export const NoSectionAccess = () => (
	<p className="text-sm text-muted-foreground">
		Your role has no access to this server.
	</p>
);

const useAddServer = () => {
	const navigate = useNavigate();
	const { addServer } = useSearch({ strict: false });
	const [isAddOpen, setOpen] = useState(!!addServer);
	const setIsAddOpen = (open: boolean) => {
		setOpen(open);
		if (!open && addServer) {
			navigate({ to: "/infrastructure", search: {}, replace: true });
		}
	};
	return { isAddOpen, setIsAddOpen };
};

const NoServers = () => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { isAddOpen, setIsAddOpen } = useAddServer();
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
						<HandleServers open={isAddOpen} onOpenChange={setIsAddOpen} />
					</>
				)}
			</div>
		</div>
	);
};
