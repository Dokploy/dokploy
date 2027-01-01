import { CodeIcon, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { SaveAzureDevopsProvider } from "~/components/dashboard/application/general/generic/save-azure-devops-provider";
import { UnauthorizedGitProvider } from "~/components/dashboard/application/general/generic/unauthorized-git-provider";
import { GitIcon } from "~/components/icons/data-tools-icons";
import { getRepositoryUrl } from "~/components/shared/repository-url";
import {
	CancelSourceContext,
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
import { ComposeFileEditor } from "../compose-file-editor";
import { ShowConvertedCompose } from "../show-converted-compose";
import { SaveBitbucketProviderCompose } from "./save-bitbucket-provider-compose";
import { SaveGitProviderCompose } from "./save-git-provider-compose";
import { SaveGiteaProviderCompose } from "./save-gitea-provider-compose";
import { SaveGithubProviderCompose } from "./save-github-provider-compose";
import { SaveGitlabProviderCompose } from "./save-gitlab-provider-compose";

type Kind = "repository" | "raw";

const KINDS = [
	{
		value: "repository",
		label: "Repository",
		icon: <GitIcon className="size-4" />,
	},
	{ value: "raw", label: "Raw", icon: <CodeIcon className="size-4" /> },
] satisfies { value: Kind; label: string; icon: React.ReactNode }[];

interface Props {
	composeId: string;
}

export const ShowProviderFormCompose = ({ composeId }: Props) => {
	const { connected, isLoading } = useConnectedRepoProviders();
	const { data: compose, refetch } = api.compose.one.useQuery({ composeId });
	const { mutateAsync: disconnectGitProvider } =
		api.compose.disconnectGitProvider.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEdit = !!permissions?.service.create;

	const sourceType = compose?.sourceType;
	const summary = compose && sourceType !== "raw" ? repoSummary(compose) : null;

	const [editing, setEditing] = useState(false);
	const [kind, setKind] = useState<Kind>("repository");
	const [provider, setProvider] = useState<RepoProvider>("github");

	useEffect(() => {
		if (!sourceType) return;
		setEditing(false);
		setKind(sourceType === "raw" ? "raw" : "repository");
		if (isRepoProvider(sourceType)) setProvider(sourceType);
	}, [sourceType, summary]);

	const activeProvider = connected.includes(provider)
		? provider
		: (connected[0] ?? "git");

	if (isLoading || !compose) {
		return (
			<div className="flex min-h-24 items-center justify-center gap-2 text-sm text-muted-foreground">
				<Loader2 className="size-4 animate-spin" />
				Loading source...
			</div>
		);
	}

	if (!compose.hasGitProviderAccess && isRepoProvider(sourceType)) {
		return (
			<UnauthorizedGitProvider
				service={compose}
				onDisconnect={async () => {
					await disconnectGitProvider({ composeId })
						.then(async () => {
							toast.success("Repository disconnected");
							await refetch();
						})
						.catch(() => toast.error("Error disconnecting repository"));
				}}
			/>
		);
	}

	if (summary && (!editing || !canEdit) && isRepoProvider(sourceType)) {
		return (
			<SourceSummary
				icon={REPO_PROVIDERS[sourceType].icon}
				label={REPO_PROVIDERS[sourceType].label}
				detail={summary}
				repositoryUrl={getRepositoryUrl(compose)}
				onChange={canEdit ? () => setEditing(true) : undefined}
			>
				{canEdit && <ShowConvertedCompose composeId={composeId} />}
			</SourceSummary>
		);
	}

	if (!canEdit) {
		return sourceType === "raw" ? (
			<ComposeFileEditor composeId={composeId} />
		) : (
			<p className="text-sm text-muted-foreground">No source configured.</p>
		);
	}

	return (
		<CancelSourceContext.Provider
			value={summary ? () => setEditing(false) : undefined}
		>
			<div className="flex flex-col gap-4 rounded-lg border p-4">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<SourceKindTabs value={kind} options={KINDS} onChange={setKind} />
					<ShowConvertedCompose composeId={composeId} />
				</div>
				{kind === "repository" && (
					<>
						<RepoProviderSelect
							value={activeProvider}
							connected={connected}
							onChange={setProvider}
						/>
						{activeProvider === "github" && (
							<SaveGithubProviderCompose composeId={composeId} />
						)}
						{activeProvider === "gitlab" && (
							<SaveGitlabProviderCompose composeId={composeId} />
						)}
						{activeProvider === "bitbucket" && (
							<SaveBitbucketProviderCompose composeId={composeId} />
						)}
						{activeProvider === "gitea" && (
							<SaveGiteaProviderCompose composeId={composeId} />
						)}
						{activeProvider === "azure-devops" && (
							<SaveAzureDevopsProvider id={composeId} type="compose" />
						)}
						{activeProvider === "git" && (
							<SaveGitProviderCompose composeId={composeId} />
						)}
					</>
				)}
				{kind === "raw" && <ComposeFileEditor composeId={composeId} />}
			</div>
		</CancelSourceContext.Provider>
	);
};
