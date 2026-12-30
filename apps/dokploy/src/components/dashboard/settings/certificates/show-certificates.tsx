import { ChevronDown, ChevronRight, ShieldCheck, Trash2 } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { HandleCertificate } from "./handle-certificate";
import {
	extractLeafCommonName,
	getCertificateChainExpirationDetails,
	getCertificateChainInfo,
	getExpirationStatus,
} from "./utils";

const EXPIRATION_TONE = {
	expired: "error",
	warning: "warning",
	valid: "success",
	unknown: "muted",
} as const;

export const ShowCertificates = () => {
	const { mutateAsync, isPending: isRemoving } =
		api.certificates.remove.useMutation();
	const { data, isPending, refetch } = api.certificates.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [expanded, setExpanded] = useState<string | null>(null);

	if (isPending) return <ListLoader />;

	if (!data?.length) {
		return (
			<StackedCard title="Certificates" className="p-0">
				<EmptyState
					icon={ShieldCheck}
					title="No certificates yet"
					description="Upload a TLS certificate to use with your domains."
					action={permissions?.certificate.create && <HandleCertificate />}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={data.length} noun="certificate">
				{permissions?.certificate.create && <HandleCertificate />}
			</ListToolbar>
			<RowList>
				{data.map((certificate) => {
					const expiration = getExpirationStatus(certificate.certificateData);
					const chainInfo = getCertificateChainInfo(
						certificate.certificateData,
					);
					const commonName = extractLeafCommonName(certificate.certificateData);
					const isExpanded = expanded === certificate.certificateId;

					return (
						<Fragment key={certificate.certificateId}>
							<Row
								title={<span className="truncate">{certificate.name}</span>}
								meta={[commonName, certificate.server?.name ?? "Dokploy server"]
									.filter(Boolean)
									.join(" · ")}
								status={
									<span className="flex shrink-0 items-center gap-2">
										{chainInfo.isChain && (
											<button
												type="button"
												onClick={() =>
													setExpanded(
														isExpanded ? null : certificate.certificateId,
													)
												}
												className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
											>
												{isExpanded ? (
													<ChevronDown className="size-3" />
												) : (
													<ChevronRight className="size-3" />
												)}
												Chain of {chainInfo.count}
											</button>
										)}
										<StatusPill tone={EXPIRATION_TONE[expiration.status]}>
											{expiration.message}
										</StatusPill>
									</span>
								}
								actions={
									<>
										{permissions?.certificate.update && (
											<HandleCertificate
												certificateId={certificate.certificateId}
											/>
										)}
										{permissions?.certificate.delete && (
											<DialogAction
												title="Delete certificate"
												description={`Delete ${certificate.name}? Domains using it fall back to Traefik's default certificate.`}
												type="destructive"
												onClick={async () => {
													await mutateAsync({
														certificateId: certificate.certificateId,
													})
														.then(() => {
															toast.success("Certificate deleted");
															refetch();
														})
														.catch(() => {
															toast.error("Error deleting certificate");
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
										)}
									</>
								}
							/>
							{isExpanded && (
								<div className="flex flex-col gap-1.5 border-b border-border bg-muted px-4 py-3 last:border-b-0">
									{getCertificateChainExpirationDetails(
										certificate.certificateData,
									).map((cert) => (
										<div
											key={cert.index}
											className="flex items-center justify-between gap-3 text-xs"
										>
											<span className="truncate">
												{cert.label}
												{cert.commonName && (
													<span className="text-muted-foreground">
														{" "}
														· {cert.commonName}
													</span>
												)}
											</span>
											<span className={cert.className}>{cert.message}</span>
										</div>
									))}
								</div>
							)}
						</Fragment>
					);
				})}
			</RowList>
		</div>
	);
};
