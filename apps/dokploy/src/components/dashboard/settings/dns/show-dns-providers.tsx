import { Link } from "@tanstack/react-router";
import { EyeIcon, Globe, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { dnsProviderIcons } from "~/components/icons/dns-provider-icons";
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
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { api } from "~/utils/api";
import { HandleDnsProvider } from "./handle-dns-provider";

const providerLabels: Record<string, string> = {
	cloudflare: "Cloudflare",
	route53: "AWS Route53",
	porkbun: "Porkbun",
	infomaniak: "Infomaniak",
	ovh: "OVHcloud",
};

export const ShowDnsProviders = () => {
	const [removingId, setRemovingId] = useState<string | null>(null);
	const { mutateAsync } = api.dnsProvider.remove.useMutation();
	const { data, isPending, refetch } = api.dnsProvider.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar p-1.5 sm:p-2.5 rounded-xl max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md">
					<CardHeader>
						<CardTitle className="text-xl flex flex-row gap-2">
							<Globe className="size-6 text-muted-foreground self-center" />
							DNS Providers
						</CardTitle>
						<CardDescription>
							Connect a DNS provider so Dokploy can create the A/CNAME record
							for a domain instead of you setting it up by hand.
						</CardDescription>
					</CardHeader>

					<CardContent className="px-3 sm:px-6 flex flex-col gap-4 border-t py-8">
						{isPending ? (
							<ListLoader />
						) : data?.length === 0 ? (
							<EmptyState
								icon={Globe}
								title="No DNS providers yet"
								description="Add Cloudflare or Route53 credentials so Dokploy can create domain records for you."
								action={
									permissions?.dnsProvider.create && <HandleDnsProvider />
								}
							/>
						) : (
							<>
								<ListToolbar count={data?.length ?? 0} noun="provider">
									{permissions?.dnsProvider.create && <HandleDnsProvider />}
								</ListToolbar>
								<ListTable columns={["Name", "Type", ""]}>
									{data?.map((provider) => {
										const ProviderIcon =
											dnsProviderIcons[provider.providerType];
										return (
											<tr
												key={provider.dnsProviderId}
												className={`${LIST_ROW} relative`}
											>
												<td className={LIST_TD}>
													<Link
														to="/settings/dns/$dnsProviderId"
														params={{ dnsProviderId: provider.dnsProviderId }}
														aria-label={`View domains for ${provider.name}`}
														className="absolute inset-0 outline-none"
													/>
													<span className="flex items-center gap-3 font-medium text-foreground">
														<ProviderIcon className="size-5 shrink-0" />
														{provider.name}
													</span>
												</td>
												<td className={`${LIST_TD} text-muted-foreground`}>
													{providerLabels[provider.providerType] ??
														provider.providerType}
												</td>
												<td className={`${LIST_TD} whitespace-nowrap`}>
													<div className="relative z-10 flex items-center justify-end gap-1">
														<Tooltip>
															<TooltipTrigger asChild>
																<Button
																	variant="ghost"
																	size="icon"
																	className="text-muted-foreground"
																	asChild
																>
																	<Link
																		to="/settings/dns/$dnsProviderId"
																		params={{
																			dnsProviderId: provider.dnsProviderId,
																		}}
																	>
																		<EyeIcon className="size-4" />
																		<span className="sr-only">
																			View domains
																		</span>
																	</Link>
																</Button>
															</TooltipTrigger>
															<TooltipContent>View domains</TooltipContent>
														</Tooltip>

														{permissions?.dnsProvider.update && (
															<HandleDnsProvider
																dnsProviderId={provider.dnsProviderId}
															/>
														)}
														{permissions?.dnsProvider.delete && (
															<Tooltip>
																<DialogAction
																	title="Delete DNS Provider"
																	description="Domains that rely on this provider to manage their records will need to be updated manually. Are you sure?"
																	type="destructive"
																	onClick={async () => {
																		setRemovingId(provider.dnsProviderId);
																		await mutateAsync({
																			dnsProviderId: provider.dnsProviderId,
																		})
																			.then(() => {
																				toast.success("DNS provider deleted");
																				refetch();
																			})
																			.catch(() => {
																				toast.error(
																					"Error deleting the DNS provider",
																				);
																			})
																			.finally(() => setRemovingId(null));
																	}}
																>
																	<TooltipTrigger asChild>
																		<Button
																			variant="ghost"
																			size="icon"
																			className="group hover:bg-red-500/10"
																			isLoading={
																				removingId === provider.dnsProviderId
																			}
																		>
																			<Trash2 className="size-4 text-muted-foreground group-hover:text-red-500" />
																			<span className="sr-only">
																				Delete provider
																			</span>
																		</Button>
																	</TooltipTrigger>
																</DialogAction>
																<TooltipContent>Delete provider</TooltipContent>
															</Tooltip>
														)}
													</div>
												</td>
											</tr>
										);
									})}
								</ListTable>
							</>
						)}
					</CardContent>
				</div>
			</Card>
		</div>
	);
};
