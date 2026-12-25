import { createContext, useContext } from "react";
import { api } from "~/utils/api";

// Kubernetes services reuse the application forms, so these hooks pick the router behind them.
export const KubernetesContext = createContext(false);

const UPDATES = {
	update: {},
	saveEnvironment: {},
	saveBuildType: {},
	saveGithubProvider: { sourceType: "github" },
	saveGitlabProvider: { sourceType: "gitlab" },
	saveBitbucketProvider: { sourceType: "bitbucket" },
	saveGiteaProvider: { sourceType: "gitea" },
	saveAzureDevopsProvider: { sourceType: "azure-devops" },
	saveGitProvider: { sourceType: "git" },
	saveDockerProvider: { sourceType: "docker" },
	disconnectGitProvider: {
		sourceType: "github",
		githubId: null,
		owner: null,
		repository: null,
		branch: null,
		gitlabId: null,
		bitbucketId: null,
		giteaId: null,
		azureDevopsId: null,
		customGitSSHKeyId: null,
	},
} as const;

export const useServiceQuery = (id: string, enabled = true) => {
	const isKubernetes = useContext(KubernetesContext);
	const application = api.application.one.useQuery(
		{ applicationId: id },
		{ enabled: enabled && !!id && !isKubernetes },
	);
	const kubernetes = api.kubernetes.one.useQuery(
		{ kubernetesId: id },
		{ enabled: enabled && !!id && isKubernetes },
	);
	return isKubernetes
		? (kubernetes as unknown as typeof application)
		: application;
};

export const useServiceMutation = <P extends keyof typeof UPDATES>(
	procedure: P,
) => {
	type Mutation = ReturnType<(typeof api.application)[P]["useMutation"]>;
	const isKubernetes = useContext(KubernetesContext);
	const application = api.application[procedure as "update"].useMutation();
	const kubernetes =
		procedure === "saveEnvironment"
			? api.kubernetes.saveEnvironment.useMutation()
			: api.kubernetes.update.useMutation();
	if (!isKubernetes) return application as unknown as Mutation;
	return {
		...kubernetes,
		mutateAsync: ({ applicationId, ...values }: { applicationId: string }) =>
			kubernetes.mutateAsync({
				kubernetesId: applicationId,
				...values,
				...UPDATES[procedure],
			}),
	} as unknown as Mutation;
};

export const useCanBuildLocally = () => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: settings } = api.settings.getWebServerSettings.useQuery();
	return !isCloud && !settings?.remoteServersOnly;
};
