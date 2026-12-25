import {
	EmailButton,
	EmailCallout,
	EmailHeading,
	EmailLayout,
	EmailText,
} from "../components";

export type TemplateProps = {
	userName: string;
	title: string;
	message: string;
	warning?: string;
	actionLabel: string;
	actionUrl: string;
};

export const CloudServerNoticeEmail = ({
	userName = "User",
	title = "Payment failed",
	message = "we could not charge the payment for your cloud server acme-x7k2p9, so it has been powered off.",
	warning,
	actionLabel = "Update Payment Method",
	actionUrl = "https://app.dokploy.com/settings/billing",
}: TemplateProps) => (
	<EmailLayout
		preview={title}
		footer="Questions about your billing? Reach us on Discord."
	>
		<EmailHeading>{title}</EmailHeading>
		<EmailText>
			Hello {userName}, {message}
		</EmailText>
		{warning && <EmailCallout tone="warning">{warning}</EmailCallout>}
		<EmailButton href={actionUrl}>{actionLabel}</EmailButton>
	</EmailLayout>
);

export default CloudServerNoticeEmail;
