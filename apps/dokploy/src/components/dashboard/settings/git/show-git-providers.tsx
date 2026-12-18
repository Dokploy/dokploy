import { formatDate } from "date-fns";
import {
	ExternalLinkIcon,
	GitBranch,
	ImportIcon,
	Loader2,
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
import { Badge } from "~/components/ui/badge";
import { Button, buttonVariants } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Switch } from "~/components/ui/switch";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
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
import { ManageRepositoryExclusions } from "./manage-repository-exclusions";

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
							<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground min-h-[25vh]">
								<span>Loading...</span>
								<Loader2 className="animate-spin size-4" />
							</div>
						) : (
							<>
								{data?.length === 0 ? (
									<div className="flex flex-col items-center gap-3 min-h-[25vh] justify-center">
										<GitBranch className="size-8 self-center text-muted-foreground" />
										<span className="text-base text-muted-foreground text-center">
											No Git Providers configured
										</span>
										{permissions?.gitProviders.create && (
											<div>
												<div className="flex items-center bg-sidebar p-1 w-full rounded-lg">
													<div className="flex flex-wrap items-center gap-4 p-3.5 rounded-lg bg-background border w-full [&>button]:grow">
														<AddGithubProvider />
														<AddGitlabProvider />
														<AddBitbucketProvider />
														<AddGiteaProvider />
														<HandleAzureDevopsProvider />
													</div>
												</div>
											</div>
										)}
									</div>
								) : (
									<div className="flex flex-col gap-4 min-h-[25vh]">
										<div className="flex flex-col gap-2 rounded-lg ">
											<span className="text-base font-medium">
												Available Providers
											</span>
											{permissions?.gitProviders.create && (
												<div className="flex items-center bg-sidebar p-1 w-full rounded-lg">
													<div className="flex flex-wrap items-center gap-4 p-3.5 rounded-lg bg-background border w-full [&>button]:grow">
														<AddGithubProvider />
														<AddGitlabProvider />
														<AddBitbucketProvider />
														<AddGiteaProvider />
														<HandleAzureDevopsProvider />
													</div>
												</div>
											)}
										</div>

										<div className="flex flex-col gap-4 rounded-lg ">
											{data?.map((gitProvider, _index) => {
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

												return (
													<div
														key={gitProvider.gitProviderId}
														className="flex items-center justify-between bg-sidebar p-1 w-full rounded-lg"
													>
														<div className="flex items-center justify-between p-3.5 rounded-lg bg-background border w-full">
															<div className="flex flex-col items-center justify-between">
																<div className="flex gap-2 flex-row items-center">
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
																	<div className="flex flex-col gap-1">
																		<span className="text-sm font-medium">
																			{gitProvider.name}
																		</span>
																		{isGithub &&
																			gitProvider.github?.githubUrl &&
																			gitProvider.github.githubUrl !==
																				DEFAULT_GITHUB_URL && (
																				<span className="text-xs text-muted-foreground">
																					{gitProvider.github.githubUrl}
																				</span>
																			)}
																		<span className="text-xs text-muted-foreground">
																			{formatDate(
																				gitProvider.createdAt,
																				"yyyy-MM-dd hh:mm:ss a",
																			)}
																		</span>
																	</div>
																	{!gitProvider.isOwner && (
																		<Badge
																			variant="secondary"
																			className="text-xs"
																		>
																			<Users className="size-3 mr-1" />
																			Shared
																		</Badge>
																	)}
																</div>
															</div>

															<div className="flex flex-row gap-1 items-center">
																{gitProvider.isOwner && (
																	<TooltipProvider delayDuration={0}>
																		<Tooltip>
																			<TooltipTrigger asChild>
																				<div className="flex items-center gap-1.5 mr-2">
																					<Users className="size-4 text-muted-foreground" />
																					<Switch
																						disabled={isToggling}
																						checked={
																							gitProvider.sharedWithOrganization
																						}
																						onCheckedChange={async (
																							checked,
																						) => {
																							await toggleShare({
																								gitProviderId:
																									gitProvider.gitProviderId,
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
																									toast.error(
																										"Error updating sharing",
																									);
																								});
																						}}
																					/>
																				</div>
																			</TooltipTrigger>
																			<TooltipContent>
																				Share with entire organization
																			</TooltipContent>
																		</Tooltip>
																	</TooltipProvider>
																)}

																{isBitbucket &&
																gitProvider.bitbucket?.isDeprecated ? (
																	<Badge variant="yellow">Deprecated</Badge>
																) : null}

																{!haveGithubRequirements && isGithub && (
																	<div className="flex flex-row gap-1 items-center">
																		<Badge
																			variant="outline"
																			className="text-xs"
																		>
																			Action Required
																		</Badge>
																		<a
																			href={`${gitProvider?.github?.githubAppName}/installations/new?state=gh_setup:${gitProvider?.github?.githubId}`}
																			className={buttonVariants({
																				size: "icon",
																				variant: "ghost",
																			})}
																		>
																			<ImportIcon className="size-4 text-primary" />
																		</a>
																	</div>
																)}
																{haveGithubRequirements && isGithub && (
																	<div className="flex flex-col gap-1">
																		<a
																			href={`${gitProvider?.github?.githubAppName}`}
																			target="_blank"
																			className={buttonVariants({
																				size: "icon",
																				variant: "ghost",
																			})}
																			rel="noopener"
																		>
																			<ExternalLinkIcon className="size-4 text-primary" />
																		</a>
																	</div>
																)}
																{!haveGitlabRequirements && isGitlab && (
																	<div className="flex flex-row gap-1 items-center">
																		<Badge
																			variant="outline"
																			className="text-xs"
																		>
																			Action Required
																		</Badge>
																		<a
																			href={`/api/providers/gitlab/authorize?gitlabId=${gitProvider.gitlab?.gitlabId}`}
																			target="_blank"
																			className={buttonVariants({
																				size: "icon",
																				variant: "ghost",
																			})}
																			rel="noopener"
																		>
																			<ImportIcon className="size-4 text-primary" />
																		</a>
																	</div>
																)}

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

																		{haveValidLicense &&
																			permissions?.gitProviders.create &&
																			(haveGithubRequirements ||
																				haveGitlabRequirements ||
																				isBitbucket ||
																				(isGitea &&
																					gitProvider.gitea?.isConfigured)) && (
																				<ManageRepositoryExclusions
																					gitProviderId={
																						gitProvider.gitProviderId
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
																				<Trash2 className="size-4 text-primary group-hover:text-red-500" />
																			</Button>
																		</DialogAction>
																	</>
																)}
															</div>
														</div>
													</div>
												);
											})}
										</div>

										<div className="flex flex-row gap-2 flex-wrap w-full justify-end mr-4">
											{/* <AddCertificate /> */}
										</div>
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
