import {
	createFileRoute,
	Link,
	redirect,
	useNavigate,
} from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import { HelpCircle, ServerOff } from "lucide-react";
import { toast } from "sonner";
import { ShowEnvironment } from "~/components/dashboard/application/environment/show-environment";
import { ShowDockerLogs } from "~/components/dashboard/application/logs/show";
import { DeleteService } from "~/components/dashboard/compose/delete-service";
import { ShowBackups } from "~/components/dashboard/database/backups/show-backups";
import { ShowExternalLibsqlCredentials } from "~/components/dashboard/libsql/general/show-external-libsql-credentials";
import { ShowGeneralLibsql } from "~/components/dashboard/libsql/general/show-general-libsql";
import { ShowInternalLibsqlCredentials } from "~/components/dashboard/libsql/general/show-internal-libsql-credentials";
import { UpdateLibsql } from "~/components/dashboard/libsql/update-libsql";
import { ContainerFreeMonitoring } from "~/components/dashboard/monitoring/free/container/show-free-container-monitoring";
import { ContainerPaidMonitoring } from "~/components/dashboard/monitoring/paid/container/show-paid-container-monitoring";
import { ShowDatabaseAdvancedSettings } from "~/components/dashboard/shared/show-database-advanced-settings";
import { TransferService } from "~/components/dashboard/shared/transfer-service";
import { LibsqlIcon } from "~/components/icons/data-tools-icons";
import { AdvanceBreadcrumb } from "~/components/shared/advance-breadcrumb";
import { StatusTooltip } from "~/components/shared/status-tooltip";
import { Badge } from "~/components/ui/badge";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { useEffectiveServerIp } from "~/hooks/use-effective-server-ip";
import { UseKeyboardNav } from "~/hooks/use-keyboard-nav";
import { pageTitle } from "~/lib/head";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

export const Route = createFileRoute(
	"/dashboard/project/$projectId/environment/$environmentId/services/libsql/$libsqlId",
)({
	validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
		tab: typeof search.tab === "string" ? search.tab : undefined,
	}),
	loader: async ({ context, params }) => {
		const libsql = await context.trpc.libsql.one
			.fetch({ libsqlId: params.libsqlId })
			.catch(() => null);
		if (!libsql) {
			throw redirect({ to: "/dashboard/home" });
		}
		await context.trpc.settings.isCloud.prefetch();
		return {
			name: libsql.name,
			projectName: libsql.environment?.project?.name,
		};
	},
	head: ({ matches, loaderData }) =>
		pageTitle(
			matches,
			`Database: ${loaderData?.name} - ${loaderData?.projectName}`,
		),
	component: Libsql,
});

function Libsql() {
	const { projectId, environmentId, libsqlId } = Route.useParams();
	const { tab = "general" } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const { data } = api.libsql.one.useQuery({ libsqlId });
	const { data: auth } = api.user.get.useQuery();

	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { ip: serverIp } = useEffectiveServerIp({
		remoteIp: data?.server?.ipAddress,
		isRemote: Boolean(data?.serverId),
		enabled: Boolean(data),
	});

	return (
		<div className="pb-10">
			<UseKeyboardNav forPage="libsql" />
			<AdvanceBreadcrumb />

			<div className="flex flex-col gap-4">
				<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl w-full">
					<div className="rounded-xl bg-background shadow-md ">
						<CardHeader className="flex w-full min-w-0 flex-col p-4 sm:p-6 items-stretch gap-3 md:gap-1.5 md:flex-row md:justify-between md:items-center">
							<div className="flex min-w-0 flex-1 flex-col">
								<CardTitle className="text-xl flex min-w-0 flex-row gap-2">
									<div className="relative flex flex-row gap-4">
										<div className="absolute -right-1  -top-2">
											<StatusTooltip status={data?.applicationStatus} />
										</div>

										<LibsqlIcon className="h-6 w-6 text-muted-foreground" />
									</div>
									<span className="min-w-0 truncate" title={data?.name}>
										{data?.name}
									</span>
								</CardTitle>
								{data?.description && (
									<CardDescription>{data?.description}</CardDescription>
								)}

								<span className="text-sm text-muted-foreground min-w-0 truncate">
									{data?.appName}
								</span>
							</div>
							<div className="flex w-full min-w-0 flex-col h-fit gap-2 md:max-w-none md:w-fit">
								<div className="flex max-w-full min-w-0 flex-row h-fit gap-2">
									<Badge
										className="min-w-0 max-w-full cursor-pointer overflow-hidden"
										onClick={() => {
											const ip = data?.server?.ipAddress || serverIp;
											if (ip) {
												copy(ip);
												toast.success("IP Address Copied!");
											}
										}}
										variant={
											!data?.serverId
												? "default"
												: data?.server?.serverStatus === "active"
													? "default"
													: "destructive"
										}
									>
										<span className="truncate">
											{data?.server?.name || "Dokploy Server"}
										</span>
									</Badge>
									{data?.server?.serverStatus === "inactive" && (
										<TooltipProvider delayDuration={0}>
											<Tooltip>
												<TooltipTrigger asChild>
													<Label className="break-all w-fit flex flex-row gap-1 items-center">
														<HelpCircle className="size-4 text-muted-foreground" />
													</Label>
												</TooltipTrigger>
												<TooltipContent
													className="z-999 w-[300px]"
													align="start"
													side="top"
												>
													<span>
														You cannot, deploy this application because the
														server is inactive, please upgrade your plan to add
														more servers.
													</span>
												</TooltipContent>
											</Tooltip>
										</TooltipProvider>
									)}
								</div>
								<div className="flex flex-row gap-2 justify-start md:justify-end">
									<UpdateLibsql libsqlId={libsqlId} />
									{(auth?.role === "owner" || auth?.canCreateServices) && (
										<TransferService
											id={libsqlId}
											type="libsql"
											serverId={data?.serverId}
										/>
									)}
									{(auth?.role === "owner" || auth?.canDeleteServices) && (
										<DeleteService id={libsqlId} type="libsql" />
									)}
								</div>
							</div>
						</CardHeader>
						<CardContent className="space-y-2 px-3 py-4 sm:px-6 md:py-8 border-t">
							{data?.server?.serverStatus === "inactive" ? (
								<div className="flex h-[55vh] border-2 rounded-xl border-dashed p-4">
									<div className="max-w-3xl mx-auto flex flex-col items-center justify-center self-center gap-3">
										<ServerOff className="size-10 text-muted-foreground self-center" />
										<span className="text-center text-base text-muted-foreground">
											This service is hosted on the server {data.server.name},
											but this server has been disabled because your current
											plan doesn't include enough servers. Please purchase more
											servers to regain access to this application.
										</span>
										<span className="text-center text-base text-muted-foreground">
											Go to{" "}
											<Link
												to="/dashboard/settings/billing"
												className="text-primary"
											>
												Billing
											</Link>
										</span>
									</div>
								</div>
							) : (
								<Tabs
									value={tab}
									defaultValue="general"
									className="w-full"
									onValueChange={(e) => {
										navigate({ search: { tab: e } });
									}}
								>
									<div className="flex flex-row items-center justify-between w-full gap-4 overflow-x-auto">
										<TabsList
											className={cn(
												"md:grid md:w-fit max-md:overflow-y-scroll justify-start",
												isCloud && data?.serverId
													? "md:grid-cols-6"
													: data?.serverId
														? "md:grid-cols-5"
														: "md:grid-cols-6",
											)}
										>
											<TabsTrigger value="general">General</TabsTrigger>
											<TabsTrigger value="environment">Environment</TabsTrigger>
											<TabsTrigger value="logs">Logs</TabsTrigger>
											{((data?.serverId && isCloud) || !data?.server) && (
												<TabsTrigger value="monitoring">Monitoring</TabsTrigger>
											)}
											<TabsTrigger value="backups">Backups</TabsTrigger>
											<TabsTrigger value="advanced">Advanced</TabsTrigger>
										</TabsList>
									</div>

									<TabsContent value="general">
										<div className="flex flex-col gap-4 pt-2.5">
											<ShowGeneralLibsql libsqlId={libsqlId} />
											<ShowInternalLibsqlCredentials libsqlId={libsqlId} />
											<ShowExternalLibsqlCredentials libsqlId={libsqlId} />
										</div>
									</TabsContent>
									<TabsContent value="environment">
										<div className="flex flex-col gap-4 pt-2.5">
											<ShowEnvironment id={libsqlId} type="libsql" />
										</div>
									</TabsContent>
									<TabsContent value="monitoring">
										<div className="pt-2.5">
											<div className="flex flex-col gap-4 border rounded-lg p-6">
												{data?.serverId && isCloud ? (
													<ContainerPaidMonitoring
														appName={data?.appName || ""}
														baseUrl={`${data?.serverId ? `http://${data?.server?.ipAddress}:${data?.server?.metricsConfig?.server?.port}` : "http://localhost:4500"}`}
														token={
															data?.server?.metricsConfig?.server?.token || ""
														}
													/>
												) : (
													<>
														{/* {monitoring?.enabledFeatures && (
															<div className="flex flex-row border w-fit p-4 rounded-lg items-center gap-2">
																<Label className="text-muted-foreground">
																	Change Monitoring
																</Label>
																<Switch
																	checked={toggleMonitoring}
																	onCheckedChange={setToggleMonitoring}
																/>
															</div>
														)}

														{toggleMonitoring ? (
															<ContainerPaidMonitoring
																appName={data?.appName || ""}
																baseUrl={`http://${monitoring?.serverIp}:${monitoring?.metricsConfig?.server?.port}`}
																token={
																	monitoring?.metricsConfig?.server?.token || ""
																}
															/>
														) : (
															<div> */}
														<ContainerFreeMonitoring
															appName={data?.appName || ""}
															serviceId={data?.libsqlId}
														/>
														{/* </div> */}
														{/* )} */}
													</>
												)}
											</div>
										</div>
									</TabsContent>
									<TabsContent value="logs">
										<div className="flex flex-col gap-4  pt-2.5">
											<ShowDockerLogs
												serverId={data?.serverId || ""}
												appName={data?.appName || ""}
												serviceId={data?.libsqlId}
											/>
										</div>
									</TabsContent>
									<TabsContent value="backups">
										<div className="flex flex-col gap-4 pt-2.5">
											<ShowBackups
												id={libsqlId}
												databaseType="libsql"
												backupType="database"
											/>
										</div>
									</TabsContent>
									<TabsContent value="advanced">
										<div className="flex flex-col gap-4 pt-2.5">
											<ShowDatabaseAdvancedSettings
												id={libsqlId}
												type="libsql"
											/>
										</div>
									</TabsContent>
								</Tabs>
							)}
						</CardContent>
					</div>
				</Card>
			</div>
		</div>
	);
}
