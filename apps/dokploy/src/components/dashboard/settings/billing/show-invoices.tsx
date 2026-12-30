import { Download, ExternalLink, FileText } from "lucide-react";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";

const formatDate = (timestamp: number | null) => {
	if (!timestamp) return "-";
	return new Date(timestamp * 1000).toLocaleDateString("en-US", {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
};

const formatAmount = (amount: number, currency: string) => {
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: currency.toUpperCase(),
	}).format(amount / 100);
};

const STATUS: Record<
	string,
	{ label: string; tone: "success" | "warning" | "error" | "muted" }
> = {
	paid: { label: "Paid", tone: "success" },
	open: { label: "Open", tone: "warning" },
	draft: { label: "Draft", tone: "muted" },
	void: { label: "Void", tone: "muted" },
	uncollectible: { label: "Uncollectible", tone: "error" },
};

export const ShowInvoices = () => {
	const { data: invoices, isPending } = api.stripe.getInvoices.useQuery();

	if (isPending) return <ListLoader rows={4} />;
	if (!invoices?.length) {
		return (
			<StackedCard title="Invoices" className="p-0">
				<EmptyState
					icon={FileText}
					title="No invoices yet"
					description="They show up here once you have a subscription."
				/>
			</StackedCard>
		);
	}

	return (
		<StackedCard title="Invoices" className="p-0">
			<RowList>
				{invoices.map((invoice) => {
					const status = STATUS[invoice.status ?? ""] ?? {
						label: invoice.status ?? "Unknown",
						tone: "muted" as const,
					};
					return (
						<Row
							key={invoice.id}
							title={invoice.number || invoice.id.slice(0, 12)}
							meta={formatDate(invoice.created)}
							status={
								<span className="flex shrink-0 items-center gap-3">
									<span className="text-sm tabular-nums">
										{formatAmount(invoice.amountDue, invoice.currency)}
									</span>
									<StatusPill tone={status.tone}>{status.label}</StatusPill>
								</span>
							}
							actions={
								<>
									{invoice.hostedInvoiceUrl && (
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground"
											aria-label="Open invoice"
											onClick={() =>
												window.open(invoice.hostedInvoiceUrl || "", "_blank")
											}
										>
											<ExternalLink className="size-3.5" />
										</Button>
									)}
									{invoice.invoicePdf && (
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground"
											aria-label="Download PDF"
											onClick={() =>
												window.open(invoice.invoicePdf || "", "_blank")
											}
										>
											<Download className="size-3.5" />
										</Button>
									)}
								</>
							}
						/>
					);
				})}
			</RowList>
		</StackedCard>
	);
};
