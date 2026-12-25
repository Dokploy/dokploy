import { Loader2, UploadCloud } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { toast } from "sonner";
import { SaveDockerProvider } from "~/components/dashboard/application/general/generic/save-docker-provider";
import { SaveGitProvider } from "~/components/dashboard/application/general/generic/save-git-provider";
import { SaveGiteaProvider } from "~/components/dashboard/application/general/generic/save-gitea-provider";
import { SaveGithubProvider } from "~/components/dashboard/application/general/generic/save-github-provider";
import { DockerIcon, GitIcon } from "~/components/icons/data-tools-icons";
import {
	isRepoProvider,
	REPO_PROVIDERS,
	type RepoProvider,
	RepoProviderSelect,
	repoSummary,
	SourceKindTabs,
	SourceSummary,
	useConnectedRepoProviders,
} from "~/components/shared/source-picker";
import { api } from "~/utils/api";
import {
	KubernetesContext,
	useServiceMutation,
	useServiceQuery,
} from "~/utils/hooks/use-service";
import { SaveAzureDevopsProvider } from "./save-azure-devops-provider";
import { SaveBitbucketProvider } from "./save-bitbucket-provider";
import { SaveDragNDrop } from "./save-drag-n-drop";
import { SaveGitlabProvider } from "./save-gitlab-provider";
import { UnauthorizedGitProvider } from "./unauthorized-git-provider";

type Kind = "repository" | "docker" | "drop";

const KINDS = [
	{
		value: "repository",
		label: "Repository",
		icon: <GitIcon className="size-4" />,
	},
	{
		value: "docker",
		label: "Docker image",
		icon: <DockerIcon className="size-4" />,
	},
	{ value: "drop", label: "Upload", icon: <UploadCloud className="size-4" /> },
] satisfies { value: Kind; label: string; icon: React.ReactNode }[];

interface Props {
	applicationId: string;
}

export const ShowProviderForm = ({ applicationId }: Props) => {
	const isKubernetes = useContext(KubernetesContext);
	const { connected, isLoading } = useConnectedRepoProviders();
	const { data: application, refetch } = useServiceQuery(applicationId);
	const { mutateAsync: disconnectGitProvider } = useServiceMutation(
		"disconnectGitProvider",
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEdit = !!permissions?.service.create;

	const sourceType = application?.sourceType;
	const summary = !application
		? null
		: sourceType === "docker"
			? application.dockerImage
			: sourceType === "drop"
				? application.dropBuildPath || "Uploaded archive"
				: repoSummary(application);

	const [editing, setEditing] = useState(false);
	const [kind, setKind] = useState<Kind>("repository");
	const [provider, setProvider] = useState<RepoProvider>("github");

	useEffect(() => {
		if (!sourceType) return;
		setEditing(false);
		setKind(
			sourceType === "docker" || sourceType === "drop"
				? sourceType
				: "repository",
		);
		if (isRepoProvider(sourceType)) setProvider(sourceType);
	}, [sourceType, summary]);

	const activeProvider = connected.includes(provider)
		? provider
		: (connected[0] ?? "git");

	if (isLoading || !application) {
		return (
			<div className="flex min-h-24 items-center justify-center gap-2 text-sm text-muted-foreground">
				<Loader2 className="size-4 animate-spin" />
				Loading source...
			</div>
		);
	}

	if (!application.hasGitProviderAccess && isRepoProvider(sourceType)) {
		return (
			<UnauthorizedGitProvider
				service={application}
				onDisconnect={async () => {
					await disconnectGitProvider({ applicationId })
						.then(async () => {
							toast.success("Repository disconnected");
							await refetch();
						})
						.catch(() => toast.error("Error disconnecting repository"));
				}}
			/>
		);
	}

	if (summary && (!editing || !canEdit)) {
		const meta = isRepoProvider(sourceType)
			? REPO_PROVIDERS[sourceType]
			: KINDS.find((k) => k.value === sourceType);
		return (
			<SourceSummary
				icon={meta?.icon}
				label={meta?.label ?? ""}
				detail={summary}
				onChange={canEdit ? () => setEditing(true) : undefined}
			/>
		);
	}

	if (!canEdit) {
		return (
			<p className="text-sm text-muted-foreground">No source configured.</p>
		);
	}

	return (
		<div className="flex flex-col gap-4 rounded-lg border p-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<SourceKindTabs
					value={kind}
					options={
						isKubernetes ? KINDS.filter((k) => k.value !== "drop") : KINDS
					}
					onChange={setKind}
				/>
				{summary && (
					<button
						type="button"
						onClick={() => setEditing(false)}
						className="text-sm text-muted-foreground hover:text-foreground"
					>
						Cancel
					</button>
				)}
			</div>
			{kind === "repository" && (
				<>
					<RepoProviderSelect
						value={activeProvider}
						connected={connected}
						onChange={setProvider}
					/>
					{activeProvider === "github" && (
						<SaveGithubProvider applicationId={applicationId} />
					)}
					{activeProvider === "gitlab" && (
						<SaveGitlabProvider applicationId={applicationId} />
					)}
					{activeProvider === "bitbucket" && (
						<SaveBitbucketProvider applicationId={applicationId} />
					)}
					{activeProvider === "gitea" && (
						<SaveGiteaProvider applicationId={applicationId} />
					)}
					{activeProvider === "azure-devops" && (
						<SaveAzureDevopsProvider id={applicationId} type="application" />
					)}
					{activeProvider === "git" && (
						<SaveGitProvider applicationId={applicationId} />
					)}
				</>
			)}
			{kind === "docker" && (
				<SaveDockerProvider applicationId={applicationId} />
			)}
			{kind === "drop" && <SaveDragNDrop applicationId={applicationId} />}
		</div>
	);
};
