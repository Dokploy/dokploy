import {
	EmailButton,
	EmailDetails,
	EmailHeading,
	EmailLayout,
	EmailStatus,
	EmailText,
} from "../components";

export type TemplateProps = {
	userName: string;
	invoiceNumber: string;
	amountPaid: string;
	currency: string;
	date: string;
	hostedInvoiceUrl: string;
};

export const InvoiceNotificationEmail = ({
	userName = "User",
	invoiceNumber = "INV-0001",
	amountPaid = "$4.50",
	currency = "usd",
	date = "2024-01-01",
	hostedInvoiceUrl = "https://invoice.stripe.com/example",
}: TemplateProps) => (
	<EmailLayout
		preview={`Your Dokploy invoice ${invoiceNumber} for ${amountPaid} is ready`}
		footer="Questions about your billing? Reach us on Discord."
	>
		<EmailStatus tone="success">Payment received</EmailStatus>
		<EmailHeading>Thanks for your payment</EmailHeading>
		<EmailText>
			Hello {userName}, here's a summary of your invoice. A PDF copy is attached
			to this email.
		</EmailText>
		<EmailDetails
			rows={[
				{ label: "Invoice", value: invoiceNumber },
				{ label: "Date", value: date },
				{
					label: "Amount paid",
					value: `${amountPaid} ${currency.toUpperCase()}`,
				},
			]}
		/>
		<EmailButton href={hostedInvoiceUrl}>View invoice</EmailButton>
	</EmailLayout>
);

export default InvoiceNotificationEmail;
