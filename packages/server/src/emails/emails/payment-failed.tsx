import {
	EmailButton,
	EmailCallout,
	EmailDetails,
	EmailHeading,
	EmailLayout,
	EmailStatus,
	EmailText,
} from "../components";

export type TemplateProps = {
	userName: string;
	invoiceNumber: string;
	amountDue: string;
	currency: string;
	date: string;
	hostedInvoiceUrl: string;
};

export const PaymentFailedEmail = ({
	userName = "User",
	invoiceNumber = "INV-0001",
	amountDue = "$4.50",
	currency = "usd",
	date = "2024-01-01",
	hostedInvoiceUrl = "https://invoice.stripe.com/example",
}: TemplateProps) => (
	<EmailLayout
		preview={`Action required: your Dokploy payment for ${amountDue} failed`}
		footer="Questions about your billing? Reach us on Discord."
	>
		<EmailStatus tone="error">Payment failed</EmailStatus>
		<EmailHeading>We couldn't process your payment</EmailHeading>
		<EmailText>
			Hello {userName}, update your payment method to avoid any interruption.
		</EmailText>
		<EmailDetails
			rows={[
				{ label: "Invoice", value: invoiceNumber },
				{ label: "Date", value: date },
				{
					label: "Amount due",
					value: `${amountDue} ${currency.toUpperCase()}`,
				},
			]}
		/>
		<EmailCallout tone="warning">
			If the payment isn't resolved, your servers will be deactivated.
		</EmailCallout>
		<EmailButton href={hostedInvoiceUrl}>Update payment method</EmailButton>
	</EmailLayout>
);

export default PaymentFailedEmail;
