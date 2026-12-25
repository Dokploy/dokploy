import { Link } from "@tanstack/react-router";
import { ArrowLeft, Globe, Loader2 } from "lucide-react";
import { BillingLink } from "~/components/shared/alert-block";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
	ListToolbar,
} from "~/components/shared/list-states";
import { api } from "~/utils/api";

interface Props {
	dnsProviderId: string;
}

const RecordCount = ({
	dnsProviderId,
	zoneId,
}: {
	dnsProviderId: string;
	zoneId: string;
}) => {
	const { data, isPending, isError } = api.dnsProvider.listRecords.useQuery({
		dnsProviderId,
		zoneId,
	});

	if (isPending) {
		return <Loader2 className="animate-spin size-4 text-muted-foreground" />;
	}

	if (isError) {
		return (
			<span className="text-xs text-muted-foreground">Records unavailable</span>
		);
	}

	return (
		<span className="text-xs text-muted-foreground tabular-nums">
			{data.length === 0
				? "No records"
				: `${data.length} record${data.length === 1 ? "" : "s"}`}
		</span>
	);
};

export const ShowDnsZones = ({ dnsProviderId }: Props) => {
	const { data: provider } = api.dnsProvider.one.useQuery({ dnsProviderId });
	const { data, isPending, isError, error } =
		api.dnsProvider.listZones.useQuery({ dnsProviderId }, { retry: false });

	return (
		<div className="flex flex-col gap-4">
			<DnsBreadcrumb providerName={provider?.name} />
			{isError ? (
				<p className="app-error">
					{error.message}
					<BillingLink message={error.message} />
				</p>
			) : isPending ? (
				<ListLoader rows={4} />
			) : data?.length === 0 ? (
				<EmptyState
					icon={Globe}
					title="No domains found"
					description="These credentials can't reach any zone. Check the token's access."
				/>
			) : (
				<>
					<ListToolbar count={data?.length ?? 0} noun="domain" />
					<ListTable columns={["Domain", "Records"]}>
						{data?.map((zone) => (
							<tr key={zone.id} className={`${LIST_ROW} relative`}>
								<td className={LIST_TD}>
									<Link
										to="/settings/dns/$dnsProviderId/$zoneId"
										params={{ dnsProviderId, zoneId: zone.id }}
										aria-label={`View records for ${zone.name}`}
										className="absolute inset-0 outline-none"
									/>
									<span className="font-medium text-foreground">
										{zone.name}
									</span>
								</td>
								<td className={`${LIST_TD} whitespace-nowrap`}>
									<RecordCount dnsProviderId={dnsProviderId} zoneId={zone.id} />
								</td>
							</tr>
						))}
					</ListTable>
				</>
			)}
		</div>
	);
};

export const DnsBreadcrumb = ({
	providerName,
	dnsProviderId,
	zoneName,
}: {
	providerName?: string;
	dnsProviderId?: string;
	zoneName?: string;
}) => (
	<nav
		aria-label="DNS breadcrumb"
		className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"
	>
		<Link
			to="/settings/$section"
			params={{ section: "dns" }}
			className="flex items-center gap-1.5 hover:text-foreground"
		>
			<ArrowLeft className="size-3.5" />
			Providers
		</Link>
		<span className="text-muted-foreground/40">/</span>
		{zoneName && dnsProviderId ? (
			<>
				<Link
					to="/settings/dns/$dnsProviderId"
					params={{ dnsProviderId }}
					className="truncate hover:text-foreground"
				>
					{providerName ?? "Domains"}
				</Link>
				<span className="text-muted-foreground/40">/</span>
				<span className="truncate font-medium text-foreground">{zoneName}</span>
			</>
		) : (
			<span className="truncate font-medium text-foreground">
				{providerName ?? "Domains"}
			</span>
		)}
	</nav>
);
