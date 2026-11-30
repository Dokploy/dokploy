import { validateRequest } from "@dokploy/server/lib/auth";
import { createServerSideHelpers } from "@trpc/react-query/server";
import copy from "copy-to-clipboard";
import { HelpCircle, Pin, ServerOff } from "lucide-react";
import type {
	GetServerSidePropsContext,
	InferGetServerSidePropsType,
} from "next";
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";
import superjson from "superjson";
import { ShowEnvironment } from "@/components/dashboard/application/environment/show-environment";
import { ShowDockerLogs } from "@/components/dashboard/application/logs/show";
import { DeleteService } from "@/components/dashboard/compose/delete-service";
import { ShowBackups } from "@/components/dashboard/database/backups/show-backups";
import { ContainerFreeMonitoring } from "@/components/dashboard/monitoring/free/container/show-free-container-monitoring";
import { ContainerPaidMonitoring } from "@/components/dashboard/monitoring/paid/container/show-paid-container-monitoring";
import { ShowExternalMysqlCredentials } from "@/components/dashboard/mysql/general/show-external-mysql-credentials";
import { ShowGeneralMysql } from "@/components/dashboard/mysql/general/show-general-mysql";
import { ShowInternalMysqlCredentials } from "@/components/dashboard/mysql/general/show-internal-mysql-credentials";
import { UpdateMysql } from "@/components/dashboard/mysql/update-mysql";
import { ShowDatabaseAdvancedSettings } from "@/components/dashboard/shared/show-database-advanced-settings";
import { TransferService } from "@/components/dashboard/shared/transfer-service";
import { MysqlIcon } from "@/components/icons/data-tools-icons";
import { DashboardLayout } from "@/components/layouts/dashboard-layout";
import { AdvanceBreadcrumb } from "@/components/shared/advance-breadcrumb";
import { StatusTooltip } from "@/components/shared/status-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { UseKeyboardNav } from "@/hooks/use-keyboard-nav";
import { cn } from "@/lib/utils";
import { appRouter } from "@/server/api/root";
import { api } from "@/utils/api";
import { useWhitelabeling } from "@/utils/hooks/use-whitelabeling";

type TabState = "projects" | "monitoring" | "settings" | "backups" | "advanced";

const MySql = (
	props: InferGetServerSidePropsType<typeof getServerSideProps>,
) => {
	const [_toggleMonitoring, _setToggleMonitoring] = useState(false);
	const { mysqlId, activeTab } = props;
	const router = useRouter();
	const { projectId, environmentId } = router.query;
	const [tab, setSab] = useState<TabState>(activeTab);
	const { data } = api.mysql.one.useQuery({ mysqlId });
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	const utils = api.useUtils();
	const { mutate: togglePin, isPending: pinPending } = api.user.toggleServicePin.useMutation({
		onSuccess: () => utils.user.get.invalidate(),
	});
	const isPinned =
		auth?.user?.pinnedServices?.includes(`mysql:${mysqlId}`) ?? false;

	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: serverIp } = api.settings.getIp.useQuery();
	const { data: environments } = api.environment.byProjectId.useQuery({
		projectId: data?.environment?.projectId || "",
	});
	const { config: whitelabeling } = useWhitelabeling();
	const appName = whitelabeling?.appName || "Dokploy";
	const environmentDropdownItems =
		environments?.map((env) => ({
			name: env.name,
			href: `/dashboard/project/${projectId}/environment/${env.environmentId}`,
		})) || [];

	return (
		<div className="pb-10">
			<UseKeyboardNav forPage="mysql" />
			<AdvanceBreadcrumb />
			<div className="flex flex-col gap-4">
				<Head>
					<title>
						Database: {data?.name} - {data?.environment?.project?.name} |
						{appName}
					</title>
				</Head>
				<div className="w-full">
					<Card className="h-full bg-sidebar  p-2.5 rounded-xl w-full">
						<div className="rounded-xl bg-background shadow-md ">
							<CardHeader className="flex w-full min-w-0 flex-row justify-between items-center">
								<div className="flex min-w-0 flex-1 flex-col">
									<CardTitle className="text-xl flex min-w-0 flex-row gap-2">
										<div className="relative flex flex-row gap-4">
											<div className="absolute -right-1  -top-2">
												<StatusTooltip status={data?.applicationStatus} />
											</div>

											<MysqlIcon className="h-6 w-6 text-muted-foreground" />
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
								<div className="flex max-w-[45%] min-w-0 flex-col h-fit gap-2 md:max-w-none md:w-fit">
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
															server is inactive, please upgrade your plan to
															add more servers.
														</span>
													</TooltipContent>
												</Tooltip>
											</TooltipProvider>
										)}
									</div>

									<div className="flex flex-row gap-2 justify-end">
										{permissions?.service.create && (
											<UpdateMysql mysqlId={mysqlId} />
										)}
										{permissions?.service.create && (
											<TransferService
												id={mysqlId}
												type="mysql"
												serverId={data?.serverId}
											/>
										)}
										{permissions?.service.delete && (
											<DeleteService id={mysqlId} type="mysql" />
										)}
										<TooltipProvider delayDuration={0}>
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant="ghost"
														size="icon"
														isLoading={pinPending}
														onClick={() =>
															togglePin({
																serviceType: "mysql",
																serviceId: mysqlId,
															})
														}
														aria-label={isPinned ? "Unpin service" : "Pin service"}
													>
														<Pin
															className={`size-4 ${isPinned ? "fill-current text-primary" : ""}`}
														/>
													</Button>
												</TooltipTrigger>
												<TooltipContent side="bottom">
													{isPinned ? "Unpin service" : "Pin service"}
												</TooltipContent>
											</Tooltip>
										</TooltipProvider>
									</div>
								</div>
							</CardHeader>
							<CardContent className="space-y-2 py-8 border-t">
								{data?.server?.serverStatus === "inactive" ? (
									<div className="flex h-[55vh] border-2 rounded-xl border-dashed p-4">
										<div className="max-w-3xl mx-auto flex flex-col items-center justify-center self-center gap-3">
											<ServerOff className="size-10 text-muted-foreground self-center" />
											<span className="text-center text-base text-muted-foreground">
												This service is hosted on the server {data.server.name},
												but this server has been disabled because your current
												plan doesn't include enough servers. Please purchase
												more servers to regain access to this application.
											</span>
											<span className="text-center text-base text-muted-foreground">
												Go to{" "}
												<Link
													href="/dashboard/settings/billing"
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
											setSab(e as TabState);
											const newPath = `/dashboard/project/${projectId}/environment/${environmentId}/services/mysql/${mysqlId}?tab=${e}`;

											router.push(newPath, undefined, { shallow: true });
										}}
									>
										<div className="flex flex-row items-center justify-between w-full gap-4 overflow-x-auto">
											<TabsList
												className={cn(
													"md:grid md:w-fit max-md:overflow-y-scroll justify-start ",
													isCloud && data?.serverId
														? "md:grid-cols-6"
														: data?.serverId
															? "md:grid-cols-5"
															: "md:grid-cols-6",
												)}
											>
												<TabsTrigger value="general">General</TabsTrigger>
												{permissions?.envVars.read && (
													<TabsTrigger value="environment">
														Environment
													</TabsTrigger>
												)}
												{permissions?.logs.read && (
													<TabsTrigger value="logs">Logs</TabsTrigger>
												)}
												{permissions?.monitoring.read &&
													((data?.serverId && isCloud) || !data?.server) && (
														<TabsTrigger value="monitoring">
															Monitoring
														</TabsTrigger>
													)}
												<TabsTrigger value="backups">Backups</TabsTrigger>
												{permissions?.service.create && (
													<TabsTrigger value="advanced">Advanced</TabsTrigger>
												)}
											</TabsList>
										</div>

										<TabsContent value="general">
											<div className="flex flex-col gap-4 pt-2.5">
												<ShowGeneralMysql mysqlId={mysqlId} />
												<ShowInternalMysqlCredentials mysqlId={mysqlId} />
												<ShowExternalMysqlCredentials mysqlId={mysqlId} />
											</div>
										</TabsContent>
										{permissions?.envVars.read && (
											<TabsContent value="environment" className="w-full">
												<div className="flex flex-col gap-4 pt-2.5">
													<ShowEnvironment id={mysqlId} type="mysql" />
												</div>
											</TabsContent>
										)}
										{permissions?.monitoring.read && (
											<TabsContent value="monitoring">
												<div className="pt-2.5">
													<div className="flex flex-col gap-4 border rounded-lg p-6">
														{data?.serverId && isCloud ? (
															<ContainerPaidMonitoring
																appName={data?.appName || ""}
																baseUrl={`${data?.serverId ? `http://${data?.server?.ipAddress}:${data?.server?.metricsConfig?.server?.port}` : "http://localhost:4500"}`}
																token={
																	data?.server?.metricsConfig?.server?.token ||
																	""
																}
															/>
														) : (
															<>
																<ContainerFreeMonitoring
																	appName={data?.appName || ""}
																	serviceId={data?.mysqlId}
																/>
															</>
														)}
													</div>
												</div>
											</TabsContent>
										)}
										{permissions?.logs.read && (
											<TabsContent value="logs">
												<div className="flex flex-col gap-4  pt-2.5">
													<ShowDockerLogs
														serverId={data?.serverId || ""}
														appName={data?.appName || ""}
														serviceId={data?.mysqlId}
													/>
												</div>
											</TabsContent>
										)}
										<TabsContent value="backups">
											<div className="flex flex-col gap-4 pt-2.5">
												<ShowBackups
													id={mysqlId}
													databaseType="mysql"
													backupType="database"
												/>
											</div>
										</TabsContent>
										{permissions?.service.create && (
											<TabsContent value="advanced">
												<div className="flex flex-col gap-4 pt-2.5">
													<ShowDatabaseAdvancedSettings
														id={mysqlId}
														type="mysql"
													/>
												</div>
											</TabsContent>
										)}
									</Tabs>
								)}
							</CardContent>
						</div>
					</Card>
				</div>
			</div>
		</div>
	);
};

export default MySql;
MySql.getLayout = (page: ReactElement) => {
	return <DashboardLayout>{page}</DashboardLayout>;
};

export async function getServerSideProps(
	ctx: GetServerSidePropsContext<{
		mysqlId: string;
		activeTab: TabState;
		environmentId: string;
	}>,
) {
	const { query, params, req, res } = ctx;
	const activeTab = query.tab;

	const { user, session } = await validateRequest(req);
	if (!user) {
		return {
			redirect: {
				permanent: false,
				destination: "/",
			},
		};
	}
	// Fetch data from external API
	const helpers = createServerSideHelpers({
		router: appRouter,
		ctx: {
			req: req as any,
			res: res as any,
			db: null as any,
			session: session as any,
			user: user as any,
		},
		transformer: superjson,
	});

	if (typeof params?.mysqlId === "string") {
		try {
			await helpers.mysql.one.fetch({
				mysqlId: params?.mysqlId,
			});
			await helpers.settings.isCloud.prefetch();
			return {
				props: {
					trpcState: helpers.dehydrate(),
					mysqlId: params?.mysqlId,
					activeTab: (activeTab || "general") as TabState,
				},
			};
		} catch {
			return {
				redirect: {
					permanent: false,
					destination: "/dashboard/home",
				},
			};
		}
	}

	return {
		redirect: {
			permanent: false,
			destination: "/",
		},
	};
}
