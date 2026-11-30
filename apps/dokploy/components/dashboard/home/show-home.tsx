import { formatDistanceToNow } from "date-fns";
import { ArrowRight, CircuitBoard, GlobeIcon, Pin, Server, SquareStack } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import {
	LibsqlIcon,
	MariadbIcon,
	MongodbIcon,
	MysqlIcon,
	PostgresqlIcon,
	RedisIcon,
} from "@/components/icons/data-tools-icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/utils/api";

type DeploymentStatus = "idle" | "running" | "done" | "error";

const statusDotClass: Record<string, string> = {
	done: "bg-emerald-500",
	running: "bg-amber-500",
	error: "bg-red-500",
	idle: "bg-muted-foreground/40",
};

const SERVICE_TYPE_META: Record<
	string,
	{ label: string; icon: React.ComponentType<{ className?: string }> }
> = {
	application: { label: "Application", icon: GlobeIcon },
	compose: { label: "Compose", icon: CircuitBoard },
	postgres: { label: "PostgreSQL", icon: PostgresqlIcon },
	mysql: { label: "MySQL", icon: MysqlIcon },
	mongo: { label: "MongoDB", icon: MongodbIcon },
	redis: { label: "Redis", icon: RedisIcon },
	mariadb: { label: "MariaDB", icon: MariadbIcon },
	libsql: { label: "Libsql", icon: LibsqlIcon },
};

function getServiceInfo(d: any) {
	const app = d.application;
	const comp = d.compose;
	const serverName: string =
		d.server?.name ?? app?.server?.name ?? comp?.server?.name ?? "Dokploy";
	if (app?.environment?.project && app.environment) {
		return {
			name: app.name as string,
			environment: app.environment.name as string,
			projectName: app.environment.project.name as string,
			serverName,
			href: `/dashboard/project/${app.environment.project.projectId}/environment/${app.environment.environmentId}/services/application/${app.applicationId}`,
		};
	}
	if (comp?.environment?.project && comp.environment) {
		return {
			name: comp.name as string,
			environment: comp.environment.name as string,
			projectName: comp.environment.project.name as string,
			serverName,
			href: `/dashboard/project/${comp.environment.project.projectId}/environment/${comp.environment.environmentId}/services/compose/${comp.composeId}`,
		};
	}
	return null;
}

function StatCard({
	label,
	value,
	delta,
	href,
}: {
	label: string;
	value: string;
	delta?: string;
	href?: string;
}) {
	const content = (
		<div
			className={`rounded-xl border bg-background p-5 min-h-[140px] flex flex-col justify-between h-full ${
				href ? "transition-colors hover:bg-muted/40 cursor-pointer" : ""
			}`}
		>
			<span className="text-xs uppercase tracking-wider text-muted-foreground">
				{label}
			</span>
			<div className="flex flex-col gap-1">
				<span className="text-3xl font-semibold tracking-tight">{value}</span>
				{delta && (
					<span className="text-xs text-muted-foreground">{delta}</span>
				)}
			</div>
		</div>
	);

	if (href) {
		return (
			<Link href={href} className="block h-full">
				{content}
			</Link>
		);
	}

	return content;
}

function StatusListCard({
	label,
	items,
}: {
	label: string;
	items: { dotClass: string; label: string; count: number }[];
}) {
	return (
		<div className="rounded-xl border bg-background p-5 min-h-[140px] flex flex-col gap-3">
			<span className="text-xs uppercase tracking-wider text-muted-foreground">
				{label}
			</span>
			<ul className="flex flex-col gap-1.5">
				{items.map((item) => (
					<li key={item.label} className="flex items-center gap-2.5 text-sm">
						<span
							className={`size-2 rounded-full shrink-0 ${item.dotClass}`}
							aria-hidden
						/>
						<span className="font-semibold tabular-nums w-8">{item.count}</span>
						<span className="text-muted-foreground">{item.label}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

export const ShowHome = () => {
	const { data: homeStats } = api.project.homeStats.useQuery();
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canReadDeployments = !!permissions?.deployment.read;
	const canReadLogs = !!permissions?.logs.read;
	const { data: deployments } = api.deployment.allCentralized.useQuery(
		undefined,
		{
			enabled: canReadDeployments,
			refetchInterval: 10000,
		},
	);
	const { data: pinnedServices } = api.user.getPinnedServices.useQuery(
		undefined,
		{ refetchInterval: 15000 },
	);
	const utils = api.useUtils();
	const { mutate: togglePin, isPending: pinPending } =
		api.user.toggleServicePin.useMutation({
			onSuccess: () => utils.user.getPinnedServices.invalidate(),
		});

	const firstName = auth?.user?.firstName?.trim();

	const totals = homeStats ?? {
		projects: 0,
		environments: 0,
		applications: 0,
		compose: 0,
		databases: 0,
		services: 0,
	};
	const statusBreakdown = homeStats?.status ?? {
		running: 0,
		error: 0,
		idle: 0,
	};

	const recentDeployments = useMemo(() => {
		if (!deployments) return [];
		return [...deployments]
			.sort(
				(a, b) =>
					new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
			)
			.slice(0, 10);
	}, [deployments]);

	const deployStats = useMemo(() => {
		const now = Date.now();
		const weekMs = 7 * 24 * 60 * 60 * 1000;
		const lastStart = now - weekMs;
		const prevStart = now - 2 * weekMs;

		const last: NonNullable<typeof deployments> = [];
		const prev: NonNullable<typeof deployments> = [];
		for (const d of deployments ?? []) {
			const t = new Date(d.createdAt).getTime();
			if (t >= lastStart) last.push(d);
			else if (t >= prevStart) prev.push(d);
		}

		const lastCount = last.length;
		const prevCount = prev.length;
		let delta: string | undefined;
		if (prevCount > 0) {
			const pct = Math.round(((lastCount - prevCount) / prevCount) * 100);
			delta = `${pct >= 0 ? "+" : ""}${pct}% vs prev 7d`;
		} else if (lastCount > 0) {
			delta = "no prior data";
		} else {
			delta = "no activity yet";
		}

		return { value: String(lastCount), delta };
	}, [deployments]);

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar p-2.5 rounded-xl min-h-[85vh]">
				<div className="rounded-xl bg-background shadow-md p-6 flex flex-col gap-6 h-full">
					<div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
						<h1 className="text-3xl font-semibold tracking-tight">
							{firstName ? `Welcome back, ${firstName}` : "Welcome back"}
						</h1>
						<Button asChild variant="secondary" className="w-fit">
							<Link href="/dashboard/projects">
								Go to projects
								<ArrowRight className="size-4" />
							</Link>
						</Button>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
						<StatCard
							label="Projects"
							value={String(totals.projects)}
							delta={`${totals.environments} ${totals.environments === 1 ? "environment" : "environments"}`}
							href="/dashboard/projects"
						/>
						<StatCard
							label="Services"
							value={String(totals.services)}
							delta={`${totals.applications} apps · ${totals.compose} compose · ${totals.databases} db`}
						/>
						<StatCard
							label="Deploys / 7d"
							value={deployStats.value}
							delta={deployStats.delta}
						/>
						<StatusListCard
							label="Status"
							items={[
								{
									dotClass: "bg-emerald-500",
									label: "running",
									count: statusBreakdown.running,
								},
								{
									dotClass: "bg-red-500",
									label: "errored",
									count: statusBreakdown.error,
								},
								{
									dotClass: "bg-muted-foreground/40",
									label: "idle",
									count: statusBreakdown.idle,
								},
							]}
						/>
					</div>

					<div className="rounded-xl border bg-background">
						<div className="flex items-center gap-2 px-5 py-4 border-b">
							<Pin className="size-4 text-muted-foreground" />
							<h2 className="text-sm font-semibold">Pinned</h2>
						</div>
						{(pinnedServices?.length ?? 0) === 0 ? (
							<div className="min-h-[120px] flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground p-10">
								<Pin className="size-6 opacity-30" />
								<span>No pinned services yet.</span>
								<span className="text-xs">
									Pin any service from its page header for quick access.
								</span>
							</div>
						) : (
							<ul className="divide-y">
								{pinnedServices?.map((svc) => {
									const meta = SERVICE_TYPE_META[svc.type];
									const TypeIcon = meta?.icon;
									return (
										<li
											key={`${svc.type}:${svc.id}`}
											className="flex items-center group hover:bg-muted/40 transition-colors"
										>
											<div className="flex flex-1 min-w-0 items-center gap-3 px-5 py-4">
												{TypeIcon && (
													<TypeIcon className="size-4 text-muted-foreground shrink-0" />
												)}
												<span
													className={`size-2 rounded-full shrink-0 ${statusDotClass[svc.status as DeploymentStatus] ?? statusDotClass.idle}`}
													aria-hidden
												/>
												<Link
													href={svc.href}
													className="flex flex-col min-w-0 flex-1"
												>
													<span className="text-sm truncate">{svc.name}</span>
													<span className="text-xs text-muted-foreground truncate">
														{svc.projectName} · {svc.environmentName}
													</span>
												</Link>
												<span className="text-xs text-muted-foreground w-36 hidden lg:flex items-center justify-end gap-1.5 truncate">
													<Server className="size-3 shrink-0" />
													<span className="truncate">{svc.serverName}</span>
												</span>
												<button
													type="button"
													onClick={() =>
														togglePin({
															serviceType: svc.type as
																| "application"
																| "compose"
																| "postgres"
																| "mysql"
																| "mongo"
																| "redis"
																| "mariadb"
																| "libsql",
															serviceId: svc.id,
														})
													}
													disabled={pinPending}
													className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
													aria-label="Unpin service"
												>
													<Pin className="size-3.5 fill-current" />
												</button>
											</div>
											{canReadLogs && (
												<Link
													href={`${svc.href}?tab=logs`}
													className="py-4 pl-4 pr-5 text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
												>
													logs →
												</Link>
											)}
										</li>
									);
								})}
							</ul>
						)}
					</div>

					<div className="rounded-xl border bg-background">
						<div className="flex items-center justify-between px-5 py-4 border-b">
							<div className="flex items-center gap-2">
								<SquareStack className="size-4 text-muted-foreground" />
								<h2 className="text-sm font-semibold">Recent deployments</h2>
							</div>
							{canReadDeployments && (
								<Link
									href="/dashboard/overview?tab=deployments"
									className="text-xs text-muted-foreground hover:text-foreground transition-colors"
								>
									view all →
								</Link>
							)}
						</div>
						{!canReadDeployments ? (
							<div className="min-h-[400px] flex flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground p-10">
								<SquareStack className="size-8 opacity-40" />
								<span>You do not have permission to view deployments.</span>
							</div>
						) : recentDeployments.length === 0 ? (
							<div className="min-h-[400px] flex flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground p-10">
								<SquareStack className="size-8 opacity-40" />
								<span>No deployments yet.</span>
							</div>
						) : (
							<ul className="divide-y">
								{recentDeployments.map((d) => {
									const info = getServiceInfo(d);
									if (!info) return null;
									const status = (d.status ?? "idle") as DeploymentStatus;
									return (
										<li
											key={d.deploymentId}
											className="flex items-center hover:bg-muted/40 transition-colors"
										>
											<Link
												href={info.href}
												className="flex flex-1 min-w-0 items-center gap-4 py-4 pl-5 last:pr-5"
											>
												<span
													className={`size-2 rounded-full shrink-0 ${statusDotClass[status] ?? statusDotClass.idle}`}
													aria-hidden
												/>
												<div className="flex flex-col min-w-0 flex-1">
													<span className="text-sm truncate">{info.name}</span>
													<span className="text-xs text-muted-foreground truncate">
														{info.projectName} · {info.environment}
													</span>
												</div>
												<span className="text-xs text-muted-foreground w-36 hidden lg:flex items-center justify-end gap-1.5 truncate">
													<Server className="size-3 shrink-0" />
													<span className="truncate">{info.serverName}</span>
												</span>
												<span className="text-xs text-muted-foreground w-20 text-right hidden sm:inline">
													{status}
												</span>
												<span className="text-xs text-muted-foreground w-24 text-right hidden md:inline">
													{formatDistanceToNow(new Date(d.createdAt), {
														addSuffix: true,
													})}
												</span>
											</Link>
											{canReadLogs && (
												<Link
													href={`${info.href}?tab=logs`}
													className="py-4 pl-4 pr-5 text-xs text-muted-foreground hover:text-foreground transition-colors"
												>
													logs →
												</Link>
											)}
										</li>
									);
								})}
							</ul>
						)}
					</div>
				</div>
			</Card>
		</div>
	);
};
