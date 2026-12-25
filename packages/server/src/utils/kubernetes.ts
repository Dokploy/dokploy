import type {
	kubernetesCluster,
	kubernetesDomain,
} from "@dokploy/server/db/schema";
import type { KubernetesNested } from "@dokploy/server/services/kubernetes";
import { findKubernetesClusterById } from "@dokploy/server/services/kubernetes-cluster";
import type {
	KubernetesObject,
	V1Deployment,
	V1Ingress,
	V1Secret,
	V1Service,
} from "@kubernetes/client-node";
import type { AuthConfig } from "dockerode";
import { request } from "undici";
import {
	calculateResources,
	prepareEnvironmentVariables,
} from "./docker/utils";
import { sleep } from "./process/execAsync";

const FATAL_REASONS = [
	"ImagePullBackOff",
	"InvalidImageName",
	"CreateContainerConfigError",
];

const base64 = (value: string) => Buffer.from(value).toString("base64");

export const getKubernetesError = (error: {
	body?: string;
	message: string;
}) => {
	try {
		return JSON.parse(error.body ?? "").message as string;
	} catch {
		return error.message;
	}
};

export const getKubernetesClient = async (
	cluster: Pick<
		typeof kubernetesCluster.$inferSelect,
		"apiServer" | "caData" | "token"
	>,
) => {
	const k8s = await import("@kubernetes/client-node");
	const config = new k8s.KubeConfig();
	config.loadFromClusterAndUser(
		{
			name: "cluster",
			server: cluster.apiServer,
			caData: cluster.caData,
			skipTLSVerify: false,
		},
		{ name: "dokploy", token: cluster.token },
	);
	const { origin } = new URL(cluster.apiServer);
	const authenticate = config.applySecurityAuthentication.bind(config);
	// The client follows redirects, so a malicious API server could reach our internal network.
	config.applySecurityAuthentication = async (request) => {
		await authenticate(request);
		request.setDispatcher(
			request.getDispatcher()!.compose((dispatch) => (options, handler) => {
				if (options.origin !== origin) {
					throw new Error("The cluster redirected to another host");
				}
				return dispatch(options, handler);
			}),
		);
	};
	const objects = k8s.KubernetesObjectApi.makeApiClient(config);
	return {
		apps: config.makeApiClient(k8s.AppsV1Api),
		core: config.makeApiClient(k8s.CoreV1Api),
		networking: config.makeApiClient(k8s.NetworkingV1Api),
		auth: config.makeApiClient(k8s.AuthenticationV1Api),
		apply: (manifest: KubernetesObject) =>
			objects.patch(
				manifest,
				undefined,
				undefined,
				"dokploy",
				true,
				k8s.PatchStrategy.ServerSideApply,
			),
		stream: async (path: string, signal: AbortSignal) => {
			const context = new k8s.RequestContext(
				`${cluster.apiServer.replace(/\/$/, "")}${path}`,
				k8s.HttpMethod.GET,
			);
			await config.applySecurityAuthentication(context);
			const { statusCode, body } = await request(context.getUrl(), {
				headers: context.getHeaders(),
				dispatcher: context.getDispatcher(),
				signal,
				bodyTimeout: 0,
			});
			if (statusCode !== 200) {
				const { message } = (await body.json()) as { message: string };
				throw new Error(message);
			}
			return body;
		},
	};
};

const getTarget = async (kubernetesClusterId: string) => {
	const cluster = await findKubernetesClusterById(kubernetesClusterId);
	return {
		...(await getKubernetesClient(cluster)),
		cluster,
		namespace: cluster.namespace,
	};
};

export const deployToKubernetes = async (
	service: KubernetesNested,
	image: string,
	authConfig?: AuthConfig,
) => {
	const { appName, environment, replicas, command, args } = service;
	const { apps, core, apply, namespace } = await getTarget(
		service.kubernetesClusterId,
	);
	const { Limits, Reservations } = calculateResources(service);
	const env = prepareEnvironmentVariables(
		service.env,
		environment.project.env,
		environment.env,
	);
	const labels = { app: appName };
	const deployLabels = { ...labels, "dokploy.com/deploy": `${Date.now()}` };

	const envSecret: V1Secret = {
		apiVersion: "v1",
		kind: "Secret",
		metadata: { name: `${appName}-env`, namespace, labels },
		data: Object.fromEntries(
			env.map((line) => {
				const [key = "", ...value] = line.split("=");
				return [key, base64(value.join("="))];
			}),
		),
	};
	const registrySecret: V1Secret = {
		apiVersion: "v1",
		kind: "Secret",
		metadata: { name: `${appName}-registry`, namespace, labels },
		type: "kubernetes.io/dockerconfigjson",
		data: {
			".dockerconfigjson": base64(
				JSON.stringify({
					auths: {
						[authConfig?.serveraddress || "https://index.docker.io/v1/"]: {
							username: authConfig?.username,
							password: authConfig?.password,
						},
					},
				}),
			),
		},
	};
	const deployment: V1Deployment = {
		apiVersion: "apps/v1",
		kind: "Deployment",
		metadata: { name: appName, namespace, labels },
		spec: {
			replicas,
			minReadySeconds: 5,
			progressDeadlineSeconds: 120,
			selector: { matchLabels: labels },
			strategy: { rollingUpdate: { maxSurge: 1, maxUnavailable: 0 } },
			template: {
				metadata: { labels: deployLabels },
				spec: {
					imagePullSecrets: authConfig && [{ name: `${appName}-registry` }],
					containers: [
						{
							name: "app",
							image,
							imagePullPolicy: "Always",
							envFrom: [{ secretRef: { name: `${appName}-env` } }],
							command: command ? command.split(" ") : undefined,
							args: args ?? undefined,
							resources: {
								limits: toQuantities(Limits),
								requests: toQuantities(Reservations),
							},
						},
					],
				},
			},
		},
	};

	await apply(envSecret);
	if (authConfig) await apply(registrySecret);
	await apply(deployment);
	if (service.domains.length) {
		await applyKubernetesDomains(service, service.domains);
	}

	while (true) {
		const { metadata, status } = await apps.readNamespacedDeployment({
			name: appName,
			namespace,
		});
		const observed = status?.observedGeneration === metadata?.generation;
		if (
			observed &&
			(status?.replicas ?? 0) === replicas &&
			(status?.updatedReplicas ?? 0) === replicas &&
			(status?.availableReplicas ?? 0) === replicas
		) {
			return;
		}

		const pods = await core.listNamespacedPod({
			namespace,
			labelSelector: `dokploy.com/deploy=${deployLabels["dokploy.com/deploy"]}`,
		});
		const failed = pods.items
			.map((pod) => pod.status?.containerStatuses?.[0])
			.find(
				(container) =>
					container &&
					(container.restartCount >= 3 ||
						FATAL_REASONS.includes(container.state?.waiting?.reason ?? "")),
			);
		if (failed) {
			throw new Error(
				failed.state?.waiting?.message ?? "The container keeps crashing",
			);
		}
		const expired = status?.conditions?.some(
			({ reason }) => reason === "ProgressDeadlineExceeded",
		);
		if (observed && expired) {
			throw new Error(
				status?.conditions?.map(({ message }) => message).join("\n"),
			);
		}
		await sleep(1000);
	}
};

const toQuantities = (resources?: {
	NanoCPUs?: number;
	MemoryBytes?: number;
}) => ({
	...(resources?.NanoCPUs && { cpu: `${resources.NanoCPUs}n` }),
	...(resources?.MemoryBytes && { memory: `${resources.MemoryBytes}` }),
});

export const findKubernetesPods = async (service: KubernetesNested) => {
	const { core, namespace } = await getTarget(service.kubernetesClusterId);
	const { items } = await core.listNamespacedPod({
		namespace,
		labelSelector: `app=${service.appName}`,
	});
	return items.map(({ metadata, status }) => {
		const container = status?.containerStatuses?.[0];
		return {
			containerId: metadata?.name ?? "",
			name: metadata?.name ?? "",
			state: container?.ready ? "running" : "starting",
			status: container?.state?.waiting?.reason ?? status?.phase,
		};
	});
};

const SECONDS = { s: 1, m: 60, h: 3600, d: 86400 };

export const streamKubernetesLogs = async (
	service: KubernetesNested,
	pod: string,
	{ tail, since }: { tail: string; since: string },
	signal: AbortSignal,
) => {
	const { core, stream, namespace } = await getTarget(
		service.kubernetesClusterId,
	);
	const { metadata } = await core.readNamespacedPod({ name: pod, namespace });
	if (metadata?.labels?.app !== service.appName) {
		throw new Error("The pod does not belong to this service");
	}
	const params = new URLSearchParams({
		container: "app",
		follow: "true",
		timestamps: "true",
		tailLines: tail,
	});
	if (since !== "all") {
		const unit = since.slice(-1) as keyof typeof SECONDS;
		params.set("sinceSeconds", `${Number.parseInt(since, 10) * SECONDS[unit]}`);
	}
	return stream(
		`/api/v1/namespaces/${namespace}/pods/${encodeURIComponent(pod)}/log?${params}`,
		signal,
	);
};

export const scaleOnKubernetes = async (
	service: KubernetesNested,
	replicas: number,
) => {
	const { apps, namespace } = await getTarget(service.kubernetesClusterId);
	const name = service.appName;
	const deployment = await apps.readNamespacedDeployment({ name, namespace });
	if (deployment.spec) deployment.spec.replicas = replicas;
	await apps.replaceNamespacedDeployment({ name, namespace, body: deployment });
};

type Domain = Pick<
	typeof kubernetesDomain.$inferSelect,
	"host" | "path" | "port" | "https"
>;

export const applyKubernetesDomains = async (
	{ appName, kubernetesClusterId }: KubernetesNested,
	domains: Domain[],
) => {
	const { apply, core, networking, cluster, namespace } =
		await getTarget(kubernetesClusterId);
	const labels = { app: appName };
	const metadata = { name: appName, namespace, labels };

	if (!domains.length) {
		const labelSelector = `app=${appName}`;
		await networking.deleteCollectionNamespacedIngress({
			namespace,
			labelSelector,
		});
		await core.deleteCollectionNamespacedService({ namespace, labelSelector });
		return;
	}

	const { ingressClass, clusterIssuer } = cluster;
	const ports = [...new Set(domains.map(({ port }) => port))];
	const httpsHosts = [
		...new Set(domains.filter(({ https }) => https).map(({ host }) => host)),
	];
	const service: V1Service = {
		apiVersion: "v1",
		kind: "Service",
		metadata,
		spec: {
			selector: labels,
			ports: ports.map((port) => ({ name: `port-${port}`, port })),
		},
	};
	const ingress: V1Ingress = {
		apiVersion: "networking.k8s.io/v1",
		kind: "Ingress",
		metadata: {
			...metadata,
			annotations:
				clusterIssuer && httpsHosts.length
					? { "cert-manager.io/cluster-issuer": clusterIssuer }
					: undefined,
		},
		spec: {
			ingressClassName: ingressClass ?? undefined,
			tls: httpsHosts.map((host) => ({
				hosts: [host],
				secretName: clusterIssuer ? `${host}-tls` : undefined,
			})),
			rules: domains.map(({ host, path, port }) => ({
				host,
				http: {
					paths: [
						{
							path,
							pathType: "Prefix",
							backend: { service: { name: appName, port: { number: port } } },
						},
					],
				},
			})),
		},
	};
	await apply(service);
	await apply(ingress);
};

export const findKubernetesAddress = async (service: KubernetesNested) => {
	const { networking, namespace } = await getTarget(
		service.kubernetesClusterId,
	);
	const { status } = await networking.readNamespacedIngress({
		name: service.appName,
		namespace,
	});
	const address = status?.loadBalancer?.ingress?.[0];
	return address?.hostname ?? address?.ip ?? null;
};

export const removeFromKubernetes = async (service: KubernetesNested) => {
	const { apps, core, namespace } = await getTarget(
		service.kubernetesClusterId,
	);
	const labelSelector = `app=${service.appName}`;
	await apps.deleteCollectionNamespacedDeployment({ namespace, labelSelector });
	await core.deleteCollectionNamespacedSecret({ namespace, labelSelector });
	if (service.domains.length) await applyKubernetesDomains(service, []);
};
