import { ChevronDown, ChevronRight, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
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
import { HandleCertificate } from "./handle-certificate";
import {
	extractLeafCommonName,
	getCertificateChainExpirationDetails,
	getCertificateChainInfo,
	getExpirationStatus,
} from "./utils";

export const ShowCertificates = () => {
	const { mutateAsync, isPending: isRemoving } =
		api.certificates.remove.useMutation();
	const { data, isPending, refetch } = api.certificates.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [expandedChains, setExpandedChains] = useState<Set<string>>(new Set());

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="">
						<CardTitle className="text-xl flex flex-row gap-2">
							<ShieldCheck className="size-6 text-muted-foreground self-center" />
							Certificates
						</CardTitle>
						<CardDescription>
							Create certificates in the Traefik directory
						</CardDescription>

						<AlertBlock type="warning">
							Certificates are created in the Traefik directory. Traefik uses
							these certificates to secure your applications. Using invalid
							certificates can break your Traefik instance, preventing access to
							your applications.
						</AlertBlock>
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-8 border-t">
						{isPending ? (
							<ListLoader />
						) : (
							<>
								{data?.length === 0 ? (
									<EmptyState
										icon={ShieldCheck}
										title="No certificates yet"
										description="Upload a custom SSL/TLS certificate to use with your domains."
										action={
											permissions?.certificate.create && <HandleCertificate />
										}
									/>
								) : (
									<div className="flex flex-col gap-4">
										<ListToolbar count={data?.length ?? 0} noun="certificate">
											{permissions?.certificate.create && <HandleCertificate />}
										</ListToolbar>
										<ListTable columns={["Name", "Server", "Expiration", ""]}>
											{data?.map((certificate) => {
												const expiration = getExpirationStatus(
													certificate.certificateData,
												);
												const chainInfo = getCertificateChainInfo(
													certificate.certificateData,
												);
												const commonName = extractLeafCommonName(
													certificate.certificateData,
												);
												const chainDetails = chainInfo.isChain
													? getCertificateChainExpirationDetails(
															certificate.certificateData,
														)
													: null;
												const isExpanded = expandedChains.has(
													certificate.certificateId,
												);

												const toggleChain = () => {
													setExpandedChains((prev) => {
														const next = new Set(prev);
														if (next.has(certificate.certificateId)) {
															next.delete(certificate.certificateId);
														} else {
															next.add(certificate.certificateId);
														}
														return next;
													});
												};

												return (
													<tr
														key={certificate.certificateId}
														className={LIST_ROW}
													>
														<td className={LIST_TD}>
															<span className="font-medium text-foreground">
																{certificate.name}
															</span>
															{commonName && (
																<span className="mt-0.5 block text-xs text-muted-foreground">
																	{commonName}
																</span>
															)}
															{chainInfo.isChain && (
																<button
																	type="button"
																	onClick={toggleChain}
																	className="mt-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
																>
																	{isExpanded ? (
																		<ChevronDown className="size-3" />
																	) : (
																		<ChevronRight className="size-3" />
																	)}
																	Chain · {chainInfo.count} certificates
																</button>
															)}
															{isExpanded && (
																<div className="mt-2 flex flex-col gap-2 border-l pl-3">
																	{chainDetails?.map((cert) => (
																		<div
																			key={cert.index}
																			className="flex flex-col"
																		>
																			<span className="text-xs text-foreground">
																				{cert.label}
																				{cert.commonName
																					? ` · ${cert.commonName}`
																					: ""}
																			</span>
																			<span
																				className={`text-xs ${cert.className}`}
																			>
																				{cert.message}
																			</span>
																		</div>
																	))}
																</div>
															)}
														</td>
														<td className={`${LIST_TD} text-muted-foreground`}>
															{certificate.server
																? certificate.server.name
																: "Dokploy (Local)"}
														</td>
														<td className={LIST_TD}>
															<span
																className={`text-xs ${expiration.className}`}
															>
																{expiration.message}
															</span>
															{certificate.autoRenew &&
																expiration.status !== "valid" && (
																	<span className="mt-0.5 block text-xs text-muted-foreground">
																		Auto-renewal on
																	</span>
																)}
														</td>
														<td className={`${LIST_TD} whitespace-nowrap`}>
															<div className="flex items-center justify-end gap-1">
																{permissions?.certificate.update && (
																	<HandleCertificate
																		certificateId={certificate.certificateId}
																	/>
																)}
																{permissions?.certificate.delete && (
																	<DialogAction
																		title="Delete Certificate"
																		description="Are you sure you want to delete this certificate?"
																		type="destructive"
																		onClick={async () => {
																			await mutateAsync({
																				certificateId:
																					certificate.certificateId,
																			})
																				.then(() => {
																					toast.success(
																						"Certificate deleted successfully",
																					);
																					refetch();
																				})
																				.catch(() => {
																					toast.error(
																						"Error deleting certificate",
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
