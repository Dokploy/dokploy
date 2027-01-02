import { Link } from "@tanstack/react-router";
import { formatDate } from "date-fns";
import { ChevronRight, Globe, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { dnsProviderIcons } from "~/components/icons/dns-provider-icons";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { HandleDnsProvider } from "./handle-dns-provider";

const providerLabels: Record<string, string> = {
	cloudflare: "Cloudflare",
	route53: "AWS Route53",
	porkbun: "Porkbun",
	infomaniak: "Infomaniak",
	ovh: "OVHcloud",
	hetzner: "Hetzner",
	digitalocean: "DigitalOcean",
	hostinger: "Hostinger",
	parspack: "Parspack",
	arvancloud: "ArvanCloud",
};

export const ShowDnsProviders = () => {
	const [removingId, setRemovingId] = useState<string | null>(null);
	const { mutateAsync } = api.dnsProvider.remove.useMutation();
	const { data, isPending, refetch } = api.dnsProvider.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	if (isPending) return <ListLoader />;

	const addButton = permissions?.dnsProvider.create && <HandleDnsProvider />;

	if (!data?.length) {
		return (
			<StackedCard title="Providers" className="p-0">
				<EmptyState
					icon={Globe}
					title="No DNS providers yet"
					description="Connect Cloudflare, Route53 and others so Dokploy creates domain records for you."
					action={addButton}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={data.length} noun="provider">
				{addButton}
			</ListToolbar>
			<RowList>
				{data.map((provider) => {
					const ProviderIcon = dnsProviderIcons[provider.providerType];
					return (
						<Row
							key={provider.dnsProviderId}
							title={
								<Link
									to="/settings/dns/$dnsProviderId"
									params={{ dnsProviderId: provider.dnsProviderId }}
									className="flex min-w-0 items-center gap-2 hover:underline"
								>
									<ProviderIcon className="size-4 shrink-0" />
									<span className="truncate">{provider.name}</span>
								</Link>
							}
							meta={`${
								providerLabels[provider.providerType] ?? provider.providerType
							} · Added ${formatDate(provider.createdAt, "MMM d, yyyy")}`}
							actions={
								<>
									{permissions?.dnsProvider.update && (
										<HandleDnsProvider dnsProviderId={provider.dnsProviderId} />
									)}
									{permissions?.dnsProvider.delete && (
										<DialogAction
											title="Delete DNS provider"
											description={`Delete ${provider.name}? Domains using it will need their records managed by hand.`}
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
														toast.error("Error deleting the DNS provider");
													})
													.finally(() => setRemovingId(null));
											}}
										>
											<Button
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground hover:text-destructive"
												aria-label="Delete"
												isLoading={removingId === provider.dnsProviderId}
											>
												<Trash2 className="size-3.5" />
											</Button>
										</DialogAction>
									)}
									<Button
										variant="ghost"
										size="icon-sm"
										className="text-muted-foreground"
										aria-label="View zones"
										asChild
									>
										<Link
											to="/settings/dns/$dnsProviderId"
											params={{ dnsProviderId: provider.dnsProviderId }}
										>
											<ChevronRight className="size-3.5" />
										</Link>
									</Button>
								</>
							}
						/>
					);
				})}
			</RowList>
		</div>
	);
};
