import { formatDate } from "date-fns";
import {
	ExternalLinkIcon,
	GitBranch,
	ImportIcon,
	Trash2,
	Users,
} from "lucide-react";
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
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
	ListToolbar,
} from "~/components/shared/list-states";
import { Button, buttonVariants } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";
import { DEFAULT_GITHUB_URL } from "~/utils/github-utils";
import { HandleAzureDevopsProvider } from "./azure-devops/handle-azure-devops-provider";
import { AddBitbucketProvider } from "./bitbucket/add-bitbucket-provider";
import { EditBitbucketProvider } from "./bitbucket/edit-bitbucket-provider";
import { AddGiteaProvider } from "./gitea/add-gitea-provider";
import { EditGiteaProvider } from "./gitea/edit-gitea-provider";
import { AddGithubProvider } from "./github/add-github-provider";
import { EditGithubProvider } from "./github/edit-github-provider";
import { AddGitlabProvider } from "./gitlab/add-gitlab-provider";
import { EditGitlabProvider } from "./gitlab/edit-gitlab-provider";

const gitProviderLabels: Record<string, string> = {
	github: "GitHub",
	gitlab: "GitLab",
	bitbucket: "Bitbucket",
	gitea: "Gitea",
	"azure-devops": "Azure DevOps",
};

export const ShowGitProviders = () => {
	const { data, isPending, refetch } = api.gitProvider.getAll.useQuery();
	const { mutateAsync, isPending: isRemoving } =
		api.gitProvider.remove.useMutation();
	const { mutateAsync: toggleShare, isPending: isToggling } =
		api.gitProvider.toggleShare.useMutation();
	const { data: currentMember } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const isOrgAdmin =
		currentMember?.role === "owner" || currentMember?.role === "admin";

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<GitBranch className="size-6 text-muted-foreground self-center" />
							Git Providers
						</CardTitle>
						<CardDescription>
							Connect your Git provider for authentication.
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={GitBranch}
										title="No Git providers yet"
										description="Connect GitHub, GitLab, Bitbucket, Gitea or Azure DevOps to deploy services from a repository."
										action={
											permissions?.gitProviders.create && (
												<>
													<AddGithubProvider />
													<AddGitlabProvider />
													<AddBitbucketProvider />
													<AddGiteaProvider />
													<HandleAzureDevopsProvider />
												</>
											)
										}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={data?.length ?? 0} noun="provider">
											{permissions?.gitProviders.create && (
												<>
													<AddGithubProvider />
													<AddGitlabProvider />
													<AddBitbucketProvider />
													<AddGiteaProvider />
													<HandleAzureDevopsProvider />
												</>
											)}
										</ListToolbar>
										<ListTable
											columns={["Name", "Type", "Created", "Shared", ""]}
										>
											{data?.map((gitProvider) => {
												const isGithub = gitProvider.providerType === "github";
												const isGitlab = gitProvider.providerType === "gitlab";
												const isBitbucket =
													gitProvider.providerType === "bitbucket";
												const isGitea = gitProvider.providerType === "gitea";
												const isAzureDevops =
													gitProvider.providerType === "azure-devops";
												const canManage = gitProvider.isOwner || isOrgAdmin;

												const haveGithubRequirements =
													isGithub && gitProvider.github?.isConfigured;

												const haveGitlabRequirements =
													isGitlab && gitProvider.gitlab?.isConfigured;

												const needsAction =
													(isGithub && !haveGithubRequirements) ||
													(isGitlab && !haveGitlabRequirements);

												return (
													<tr
														key={gitProvider.gitProviderId}
														className={LIST_ROW}
													>
														<td className={LIST_TD}>
															<div className="flex items-center gap-3">
																<span className="flex size-5 shrink-0 items-center justify-center">
																	{isGithub && (
																		<GithubIcon className="size-5" />
																	)}
																	{isGitlab && (
																		<GitlabIcon className="size-5" />
																	)}
																	{isBitbucket && (
																		<BitbucketIcon className="size-5" />
																	)}
																	{isGitea && <GiteaIcon className="size-5" />}
																	{isAzureDevops && (
																		<AzureDevopsIcon className="size-5" />
																	)}
																</span>
																<div>
																	<span className="font-medium text-foreground">
																		{gitProvider.name}
																	</span>
																	{isGithub &&
																		gitProvider.github?.githubUrl &&
																		gitProvider.github.githubUrl !==
																			DEFAULT_GITHUB_URL && (
																			<span className="mt-0.5 block text-xs text-muted-foreground">
																				{gitProvider.github.githubUrl}
																			</span>
																		)}
																	{!gitProvider.isOwner && (
																		<span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
																			<Users className="size-3" />
																			Shared with you
																		</span>
																	)}
																</div>
															</div>
														</td>
														<td className={`${LIST_TD} text-muted-foreground`}>
															{gitProviderLabels[gitProvider.providerType] ??
																gitProvider.providerType}
															{needsAction && (
																<span className="mt-0.5 flex items-center gap-1.5 text-xs">
																	<span className="size-1.5 rounded-full bg-amber-500" />
																	Action required
																</span>
															)}
															{isBitbucket &&
																gitProvider.bitbucket?.isDeprecated && (
																	<span className="mt-0.5 flex items-center gap-1.5 text-xs">
																		<span className="size-1.5 rounded-full bg-amber-500" />
																		Deprecated
																	</span>
																)}
														</td>
														<td
															className={`${LIST_TD} whitespace-nowrap text-muted-foreground`}
														>
															{formatDate(gitProvider.createdAt, "yyyy-MM-dd")}
														</td>
														<td className={`${LIST_TD} whitespace-nowrap`}>
															{gitProvider.isOwner ? (
																<Switch
																	aria-label="Share with entire organization"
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
															) : (
																<span className="text-muted-foreground">—</span>
															)}
														</td>
														<td className={`${LIST_TD} whitespace-nowrap`}>
															<div className="flex items-center justify-end gap-1">
																<span className="flex size-9 items-center justify-center">
																	{!haveGithubRequirements && isGithub && (
																		<a
																			href={`${gitProvider?.github?.githubAppName}/installations/new?state=gh_setup:${gitProvider?.github?.githubId}`}
																			className={buttonVariants({
																				size: "icon",
																				variant: "ghost",
																			})}
																		>
																			<ImportIcon className="size-4 text-muted-foreground" />
																		</a>
																	)}
																	{haveGithubRequirements && isGithub && (
																		<a
																			href={`${gitProvider?.github?.githubAppName}`}
																			target="_blank"
																			className={buttonVariants({
																				size: "icon",
																				variant: "ghost",
																			})}
																			rel="noopener"
																		>
																			<ExternalLinkIcon className="size-4 text-muted-foreground" />
																		</a>
																	)}
																	{!haveGitlabRequirements && isGitlab && (
																		<a
																			href={`/api/providers/gitlab/authorize?gitlabId=${gitProvider.gitlab?.gitlabId}`}
																			target="_blank"
																			className={buttonVariants({
																				size: "icon",
																				variant: "ghost",
																			})}
																			rel="noopener"
																		>
																			<ImportIcon className="size-4 text-muted-foreground" />
																		</a>
																	)}
																</span>

																{canManage && (
																	<>
																		{isGithub &&
																			haveGithubRequirements &&
																			gitProvider.github?.githubId && (
																				<EditGithubProvider
																					githubId={gitProvider.github.githubId}
																				/>
																			)}

																		{isGitlab &&
																			gitProvider.gitlab?.gitlabId && (
																				<EditGitlabProvider
																					gitlabId={gitProvider.gitlab.gitlabId}
																				/>
																			)}

																		{isBitbucket &&
																			gitProvider.bitbucket?.bitbucketId && (
																				<EditBitbucketProvider
																					bitbucketId={
																						gitProvider.bitbucket.bitbucketId
																					}
																				/>
																			)}

																		{isGitea && gitProvider.gitea?.giteaId && (
																			<EditGiteaProvider
																				giteaId={gitProvider.gitea.giteaId}
																			/>
																		)}

																		{isAzureDevops &&
																			gitProvider.azureDevops
																				?.azureDevopsId && (
																				<HandleAzureDevopsProvider
																					azureDevopsId={
																						gitProvider.azureDevops
																							.azureDevopsId
																					}
																				/>
																			)}

																		<DialogAction
																			title="Delete Git Provider"
																			description={
																				gitProvider.sharedWithOrganization
																					? "This provider is shared with the organization. Deleting it will remove access for all members. Are you sure?"
																					: "Are you sure you want to delete this Git Provider?"
																			}
																			type="destructive"
																			onClick={async () => {
																				await mutateAsync({
																					gitProviderId:
																						gitProvider.gitProviderId,
																				})
																					.then(() => {
																						toast.success(
																							"Git Provider deleted successfully",
																						);
																						refetch();
																					})
																					.catch(() => {
																						toast.error(
																							"Error deleting Git Provider",
																						);
																					});
																			}}
																		>
																			<Button
																				variant="ghost"
																				size="icon"
																				className="group hover:bg-red-500/10"
																				isLoading={isRemoving}
																			>
																				<Trash2 className="size-4 text-muted-foreground group-hover:text-red-500" />
																			</Button>
																		</DialogAction>
																	</>
																)}
															</div>
														</td>
													</tr>
												);
											})}
										</ListTable>
									</div>
								)}
							</>
						)}
					</CardContent>
				</div>
			</Card>
		</div>
	);
};
