import { Link, useSearch } from "@tanstack/react-router";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";
import { AddCommand } from "~/components/dashboard/application/advanced/general/add-command";
import { ShowResources } from "~/components/dashboard/application/advanced/show-resources";
import { ShowBuildChooseForm } from "~/components/dashboard/application/build/show";
import { ShowDeployments } from "~/components/dashboard/application/deployments/show-deployments";
import { ShowEnvironment } from "~/components/dashboard/application/environment/show";
import { ShowGeneralApplication } from "~/components/dashboard/application/general/show";
import { DockerLogs } from "~/components/dashboard/application/logs/show";
import { UpdateApplication } from "~/components/dashboard/application/update-application";
import { ContainerSelect } from "~/components/dashboard/docker/logs/container-select";
import { resolveContainerSelection } from "~/components/dashboard/docker/logs/utils";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import {
	KubernetesContext,
	useCanBuildLocally,
} from "~/utils/hooks/use-service";
import { KubernetesDomains } from "./kubernetes-domains";
import { ServicePanel } from "./service-panel";
import type { CanvasService } from "./services";

export const KubernetesPanel = ({ service }: { service: CanvasService }) => {
	const kubernetesId = service.id;
	const { deployment } = useSearch({ from: "/_app/project/$projectId" });
	const { data } = api.kubernetes.one.useQuery(
		{ kubernetesId },
		{ refetchInterval: 5000 },
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEdit = !!permissions?.service.create;

	return (
		<KubernetesContext.Provider value={true}>
			<ServicePanel
				service={{
					...service,
					status: data?.applicationStatus ?? service.status,
				}}
				appName={data?.appName}
				serverId={data?.serverId}
				description={data?.description}
				menu={canEdit && <UpdateApplication applicationId={kubernetesId} />}
				sections={[
					{
						id: "deployments",
						label: "Deployments",
						hidden: !permissions?.deployment.read,
						content: (
							<ShowDeployments
								id={kubernetesId}
								type="kubernetes"
								serverId={data?.serverId ?? ""}
								refreshToken={data?.refreshToken || ""}
								initialOpenId={deployment}
							/>
						),
					},
					{
						id: "logs",
						fill: true,
						label: "Logs",
						hidden: !permissions?.logs.read,
						content: <Logs kubernetesId={kubernetesId} />,
					},
					{
						id: "environment",
						label: "Environment",
						hidden: !permissions?.envVars.read,
						content: <ShowEnvironment applicationId={kubernetesId} />,
					},
					{
						id: "general",
						label: "Source",
						settings: true,
						content: <ShowGeneralApplication applicationId={kubernetesId} />,
					},
					{
						id: "build",
						label: "Build",
						settings: true,
						hidden: !canEdit || !data || data.sourceType === "docker",
						content: (
							<>
								<ShowBuildChooseForm applicationId={kubernetesId} />
								<BuildTarget kubernetesId={kubernetesId} />
							</>
						),
					},
					{
						id: "domains",
						label: "Networking",
						settings: true,
						hidden: !permissions?.domain.read,
						content: <KubernetesDomains kubernetesId={kubernetesId} />,
					},
					{
						id: "scaling",
						label: "Scaling",
						settings: true,
						hidden: !canEdit,
						content: (
							<>
								<Replicas kubernetesId={kubernetesId} />
								<ShowResources id={kubernetesId} type="kubernetes" />
							</>
						),
					},
					{
						id: "advanced",
						label: "Container",
						settings: true,
						hidden: !canEdit,
						content: <AddCommand applicationId={kubernetesId} />,
					},
				]}
			/>
		</KubernetesContext.Provider>
	);
};

const Logs = ({ kubernetesId }: { kubernetesId: string }) => {
	const [selected, setSelected] = useState<string>();
	const {
		data: pods,
		error,
		isPending,
	} = api.kubernetes.pods.useQuery({ kubernetesId }, { refetchInterval: 5000 });
	const pod = resolveContainerSelection(selected, pods);

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			{error && <p className="app-error">{error.message}</p>}
			<ContainerSelect
				containers={pods}
				value={pod}
				onChange={setSelected}
				isLoading={isPending}
			/>
			<Suspense>
				<DockerLogs
					containerId={pod ?? "select-a-container"}
					runType="kubernetes"
					serviceId={kubernetesId}
					fill
				/>
			</Suspense>
		</div>
	);
};

const BuildTarget = ({ kubernetesId }: { kubernetesId: string }) => {
	const { data, refetch } = api.kubernetes.one.useQuery({ kubernetesId });
	const { data: servers } = api.server.withSSHKey.useQuery();
	const canBuildLocally = useCanBuildLocally();
	const { data: registries } = api.registry.all.useQuery();
	const update = api.kubernetes.update.useMutation();

	const save = (values: { registryId?: string; serverId?: string | null }) =>
		update
			.mutateAsync({ kubernetesId, ...values })
			.then(() => {
				toast.success("Build settings saved");
				refetch();
			})
			.catch((error) => toast.error(error.message));

	return (
		<Card>
			<CardHeader>
				<CardTitle>Image</CardTitle>
			</CardHeader>
			<CardContent className="grid gap-4 sm:grid-cols-2">
				<div className="flex flex-col gap-2">
					<Label htmlFor="kubernetes-server">Build on</Label>
					<Select
						value={data?.serverId ?? "local"}
						onValueChange={(value) =>
							save({ serverId: value === "local" ? null : value })
						}
					>
						<SelectTrigger id="kubernetes-server">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{canBuildLocally && (
								<SelectItem value="local">Dokploy</SelectItem>
							)}
							{servers?.map((server) => (
								<SelectItem key={server.serverId} value={server.serverId}>
									{server.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor="registry">Push to</Label>
					{registries?.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							The cluster pulls the image from a registry.{" "}
							<Link
								to="/settings/$section"
								params={{ section: "registry" }}
								className="text-foreground underline"
							>
								Add one
							</Link>
							.
						</p>
					) : (
						<Select
							value={data?.registryId ?? ""}
							onValueChange={(registryId) => save({ registryId })}
						>
							<SelectTrigger id="registry">
								<SelectValue placeholder="Select a registry" />
							</SelectTrigger>
							<SelectContent>
								{registries?.map((registry) => (
									<SelectItem
										key={registry.registryId}
										value={registry.registryId}
									>
										{registry.registryName}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}
				</div>
			</CardContent>
		</Card>
	);
};

const Replicas = ({ kubernetesId }: { kubernetesId: string }) => {
	const { data, refetch } = api.kubernetes.one.useQuery({ kubernetesId });
	const update = api.kubernetes.update.useMutation();
	const [replicas, setReplicas] = useState(1);

	useEffect(() => {
		if (data) setReplicas(data.replicas);
	}, [data?.replicas]);

	return (
		<Card>
			<CardHeader>
				<CardTitle>Replicas</CardTitle>
			</CardHeader>
			<CardContent>
				<form
					className="flex items-end justify-between gap-3"
					onSubmit={async (event) => {
						event.preventDefault();
						await update
							.mutateAsync({ kubernetesId, replicas })
							.then(() => {
								toast.success("Replicas saved. Deploy to apply them.");
								refetch();
							})
							.catch((error) => toast.error(error.message));
					}}
				>
					<div className="flex flex-1 flex-col gap-2">
						<Label htmlFor="replicas">Number of pods</Label>
						<Input
							id="replicas"
							type="number"
							min={1}
							required
							value={replicas || ""}
							onChange={(e) => setReplicas(e.target.valueAsNumber)}
						/>
					</div>
					<Button type="submit" isLoading={update.isPending}>
						Save
					</Button>
				</form>
			</CardContent>
		</Card>
	);
};
