import { formatDate } from "date-fns";
import {
	ExternalLinkIcon,
	GitBranch,
	ImportIcon,
	Plus,
	Trash2,
} from "lucide-react";
import { type ComponentType, useState } from "react";
import { toast } from "sonner";
import {
	AzureDevopsIcon,
	BitbucketIcon,
	GiteaIcon,
	GithubIcon,
	GitlabIcon,
} from "~/components/icons/data-tools-icons";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button, buttonVariants } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { Switch } from "~/components/ui/switch";
import { TabIndicator } from "~/components/ui/tab-indicator";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { DEFAULT_GITHUB_URL } from "~/utils/github-utils";
import {
	AzureDevopsProviderForm,
	EditAzureDevopsProvider,
} from "./azure-devops/handle-azure-devops-provider";
import { AddBitbucketProviderForm } from "./bitbucket/add-bitbucket-provider";
import { EditBitbucketProvider } from "./bitbucket/edit-bitbucket-provider";
import { AddGiteaProviderForm } from "./gitea/add-gitea-provider";
import { EditGiteaProvider } from "./gitea/edit-gitea-provider";
import { AddGithubProviderForm } from "./github/add-github-provider";
import { EditGithubProvider } from "./github/edit-github-provider";
import { AddGitlabProviderForm } from "./gitlab/add-gitlab-provider";
import { EditGitlabProvider } from "./gitlab/edit-gitlab-provider";
import { ManageRepositoryExclusions } from "./manage-repository-exclusions";

const PROVIDERS = [
	{
		value: "github",
		label: "GitHub",
		icon: GithubIcon,
		Form: AddGithubProviderForm,
	},
	{
		value: "gitlab",
		label: "GitLab",
		icon: GitlabIcon,
		Form: AddGitlabProviderForm,
	},
	{
		value: "bitbucket",
		label: "Bitbucket",
		icon: BitbucketIcon,
		Form: AddBitbucketProviderForm,
	},
	{
		value: "gitea",
		label: "Gitea",
		icon: GiteaIcon,
		Form: AddGiteaProviderForm,
	},
	{
		value: "azure-devops",
		label: "Azure DevOps",
		icon: AzureDevopsIcon,
		Form: AzureDevopsProviderForm,
	},
] as const satisfies readonly {
	value: string;
	label: string;
	icon: ComponentType<{ className?: string }>;
	Form: ComponentType<{ onClose: () => void }>;
}[];

const AddGitProvider = () => {
	const [isOpen, setIsOpen] = useState(false);
	const [selected, setSelected] = useState("github");
	const provider = PROVIDERS.find((p) => p.value === selected) ?? PROVIDERS[0];

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button size="xs">
					<Plus className="size-3.5" />
					Add provider
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl" resizeKey={provider.value}>
				<DialogHeader>
					<DialogTitle>Add Git provider</DialogTitle>
				</DialogHeader>
				<div className="relative isolate grid grid-cols-3 gap-0.5 rounded-lg border border-border p-0.5 sm:grid-cols-5">
					{PROVIDERS.map((p) => (
						<button
							key={p.value}
							type="button"
							aria-pressed={selected === p.value}
							onClick={() => setSelected(p.value)}
							className={cn(
								"flex flex-col items-center gap-1.5 rounded-md px-2 py-2.5 text-xs transition-colors",
								selected === p.value
									? "bg-foreground/10 font-medium text-foreground ring-1 ring-muted-foreground/30"
									: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
							)}
						>
							<p.icon className="size-5" />
							{p.label}
						</button>
					))}
					<TabIndicator variant="segment" />
				</div>
				{isOpen && (
					<provider.Form
						key={provider.value}
						onClose={() => setIsOpen(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
};

export const ShowGitProviders = () => {
	const { data, isPending, refetch } = api.gitProvider.getAll.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.gitProvider.remove.useMutation();
	const { mutateAsync: toggleShare, isPending: isToggling } =
		api.gitProvider.toggleShare.useMutation();
	const { data: currentMember } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: haveValidLicense } =
		api.licenseKey.haveValidLicenseKey.useQuery();
	const isOrgAdmin =
		currentMember?.role === "owner" || currentMember?.role === "admin";
	const canCreate = !!permissions?.gitProviders.create;

	if (isPending) return <ListLoader />;

	if (!data?.length) {
		return (
			<EmptyState
				icon={GitBranch}
				title="No Git providers yet"
				description="Connect GitHub, GitLab, Bitbucket, Gitea or Azure DevOps to deploy from a repository."
				action={canCreate && <AddGitProvider />}
			/>
		);
	}

	return (
		<div className="flex flex-col gap-4">
			<ListToolbar count={data.length} noun="provider">
				{canCreate && <AddGitProvider />}
			</ListToolbar>
			<RowList>
				{data.map((gitProvider) => {
					const type = gitProvider.providerType;
					const provider = PROVIDERS.find((p) => p.value === type);
					const Icon = provider?.icon ?? GitBranch;
					const canManage = gitProvider.isOwner || isOrgAdmin;
					const githubReady =
						type === "github" && gitProvider.github?.isConfigured;
					const gitlabReady =
						type === "gitlab" && gitProvider.gitlab?.isConfigured;
					const needsAction =
						(type === "github" && !githubReady) ||
						(type === "gitlab" && !gitlabReady);
					const customGithubUrl =
						type === "github" &&
						gitProvider.github?.githubUrl &&
						gitProvider.github.githubUrl !== DEFAULT_GITHUB_URL
							? gitProvider.github.githubUrl
							: null;

					return (
						<Row
							key={gitProvider.gitProviderId}
							title={
								<>
									<Icon className="size-4 shrink-0" />
									<span className="truncate">{gitProvider.name}</span>
								</>
							}
							meta={[
								provider?.label ?? type,
								formatDate(gitProvider.createdAt, "MMM d, yyyy"),
								customGithubUrl,
								!gitProvider.isOwner && "Shared with you",
							]
								.filter(Boolean)
								.join(" · ")}
							status={
								<span className="flex shrink-0 items-center gap-3">
									{needsAction && (
										<StatusPill tone="warning">Action required</StatusPill>
									)}
									{type === "bitbucket" &&
										gitProvider.bitbucket?.isDeprecated && (
											<StatusPill tone="warning">Deprecated</StatusPill>
										)}
									{gitProvider.isOwner && (
										<Tooltip>
											<TooltipTrigger asChild>
												<span className="flex items-center gap-2 text-xs text-muted-foreground">
													Shared
													<Switch
														aria-label="Share with organization"
														disabled={isToggling}
														checked={gitProvider.sharedWithOrganization}
														onCheckedChange={async (checked) => {
															await toggleShare({
																gitProviderId: gitProvider.gitProviderId,
																sharedWithOrganization: checked,
															})
																.then(() => {
																	toast.success(
																		checked
																			? "Provider shared with organization"
																			: "Provider unshared",
																	);
																	refetch();
																})
																.catch(() => {
																	toast.error("Error updating sharing");
																});
														}}
													/>
												</span>
											</TooltipTrigger>
											<TooltipContent>
												Let everyone in the organization use it
											</TooltipContent>
										</Tooltip>
									)}
								</span>
							}
							actions={
								<>
									<span className="flex size-9 items-center justify-center">
										{type === "github" && !githubReady && (
											<a
												href={`${gitProvider.github?.githubAppName}/installations/new?state=gh_setup:${gitProvider.github?.githubId}`}
												aria-label="Install GitHub App"
												className={cn(
													buttonVariants({ variant: "ghost", size: "icon-sm" }),
													"text-muted-foreground",
												)}
											>
												<ImportIcon className="size-3.5" />
											</a>
										)}
										{githubReady && (
											<a
												href={`${gitProvider.github?.githubAppName}`}
												target="_blank"
												rel="noopener"
												aria-label="Open GitHub App"
												className={cn(
													buttonVariants({ variant: "ghost", size: "icon-sm" }),
													"text-muted-foreground",
												)}
											>
												<ExternalLinkIcon className="size-3.5" />
											</a>
										)}
										{type === "gitlab" && !gitlabReady && (
											<a
												href={`/api/providers/gitlab/authorize?gitlabId=${gitProvider.gitlab?.gitlabId}`}
												target="_blank"
												rel="noopener"
												aria-label="Authorize GitLab"
												className={cn(
													buttonVariants({ variant: "ghost", size: "icon-sm" }),
													"text-muted-foreground",
												)}
											>
												<ImportIcon className="size-3.5" />
											</a>
										)}
									</span>
									{canManage && (
										<>
											{githubReady && gitProvider.github?.githubId && (
												<EditGithubProvider
													githubId={gitProvider.github.githubId}
												/>
											)}
											{type === "gitlab" && gitProvider.gitlab?.gitlabId && (
												<EditGitlabProvider
													gitlabId={gitProvider.gitlab.gitlabId}
												/>
											)}
											{type === "bitbucket" &&
												gitProvider.bitbucket?.bitbucketId && (
													<EditBitbucketProvider
														bitbucketId={gitProvider.bitbucket.bitbucketId}
													/>
												)}
											{type === "gitea" && gitProvider.gitea?.giteaId && (
												<EditGiteaProvider
													giteaId={gitProvider.gitea.giteaId}
												/>
											)}
											{type === "azure-devops" &&
												gitProvider.azureDevops?.azureDevopsId && (
													<EditAzureDevopsProvider
														azureDevopsId={
															gitProvider.azureDevops.azureDevopsId
														}
													/>
												)}
											{haveValidLicense &&
												canCreate &&
												(githubReady ||
													gitlabReady ||
													type === "bitbucket" ||
													(type === "gitea" &&
														gitProvider.gitea?.isConfigured)) && (
													<ManageRepositoryExclusions
														gitProviderId={gitProvider.gitProviderId}
													/>
												)}
											<DialogAction
												title="Delete Git provider"
												description={
													gitProvider.sharedWithOrganization
														? "This provider is shared with the organization. Deleting it removes access for all members."
														: "Are you sure you want to delete this Git provider?"
												}
												type="destructive"
												onClick={async () => {
													await mutateAsync({
														gitProviderId: gitProvider.gitProviderId,
													})
														.then(() => {
															toast.success("Git provider deleted");
															refetch();
														})
														.catch(() => {
															toast.error("Error deleting Git provider");
														});
												}}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground hover:text-destructive"
													aria-label="Delete"
													isLoading={isRemoving}
												>
													<Trash2 className="size-3.5" />
												</Button>
											</DialogAction>
										</>
									)}
								</>
							}
						/>
					);
				})}
			</RowList>
		</div>
	);
};
