import { Trash2, Vault } from "lucide-react";
import { toast } from "sonner";
import { vaultProviderIcons } from "~/components/icons/vault-provider-icons";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
	ListToolbar,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { api } from "~/utils/api";
import { HandleVaultProvider } from "./handle-vault-provider";

const providerLabels: Record<string, string> = {
	hashicorp: "HashiCorp Vault",
	infisical: "Infisical",
	aws: "AWS Secrets Manager",
	"aws-parameter-store": "AWS Parameter Store",
	doppler: "Doppler",
	azure: "Azure Key Vault",
	scaleway: "Scaleway Secret Manager",
	phase: "Phase",
};

export const ShowVaultProviders = () => {
	const { mutateAsync, isPending: isRemoving } =
		api.vaultProvider.remove.useMutation();
	const { data, isPending, refetch } = api.vaultProvider.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md">
					<CardHeader>
						<CardTitle className="text-xl flex flex-row gap-2">
							<Vault className="size-6 text-muted-foreground self-center" />
							Secrets Providers
						</CardTitle>
						<CardDescription>
							Connect external secret managers and reference their secrets in
							environment variables with{" "}
							<code>{"${{vault.<name>.<secret>}}"}</code>
						</CardDescription>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={Vault}
										title="No secrets providers yet"
										description="Connect an external secrets manager and reference its secrets from environment variables."
										action={
											permissions?.vaultProvider.create && (
												<HandleVaultProvider />
											)
										}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={data?.length ?? 0} noun="provider">
											{permissions?.vaultProvider.create && (
												<HandleVaultProvider />
											)}
										</ListToolbar>
										<ListTable columns={["Name", "Type", "Assigned to", ""]}>
											{data?.map((provider) => {
												const ProviderIcon =
													vaultProviderIcons[provider.providerType];
												return (
													<tr
														key={provider.vaultProviderId}
														className={LIST_ROW}
													>
														<td className={LIST_TD}>
															<div className="flex items-center gap-3">
																<ProviderIcon className="size-5 shrink-0" />
																<div>
																	<span className="font-medium text-foreground">
																		{provider.name}
																	</span>
																	<span className="mt-0.5 block text-xs text-muted-foreground">
																		{"${{vault." + provider.name + ".…}}"}
																	</span>
																</div>
															</div>
														</td>
														<td className={`${LIST_TD} text-muted-foreground`}>
															{providerLabels[provider.providerType] ??
																provider.providerType}
														</td>
														<td className={`${LIST_TD} text-muted-foreground`}>
															{provider.assignments.length === 0 ? (
																<span className="flex items-center gap-1.5">
																	<span className="size-1.5 rounded-full bg-amber-500" />
																	Not assigned
																</span>
															) : (
																`${provider.assignments.length} ${
																	provider.assignments.length === 1
																		? "project"
																		: "projects"
																}`
															)}
														</td>
														<td className={`${LIST_TD} whitespace-nowrap`}>
															<div className="flex items-center justify-end gap-1">
																{permissions?.vaultProvider.update && (
																	<HandleVaultProvider
																		vaultProviderId={provider.vaultProviderId}
																	/>
																)}
																{permissions?.vaultProvider.delete && (
																	<DialogAction
																		title="Delete Secrets Provider"
																		description="Deployments referencing this provider will fail. Are you sure?"
																		type="destructive"
																		onClick={async () => {
																			await mutateAsync({
																				vaultProviderId:
																					provider.vaultProviderId,
																			})
																				.then(() => {
																					toast.success(
																						"Secrets provider deleted",
																					);
																					refetch();
																				})
																				.catch(() => {
																					toast.error(
																						"Error deleting the secrets provider",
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
