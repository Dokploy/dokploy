import {
	EmailButton,
	EmailHeading,
	EmailLayout,
	EmailLinkFallback,
	EmailText,
} from "../components";

export type TemplateProps = {
	resetUrl: string;
};

export const ResetPasswordEmail = ({
	resetUrl = "https://app.dokploy.com/reset-password?token=123",
}: TemplateProps) => (
	<EmailLayout
		preview="Reset your Dokploy password"
		footer="If you didn't request a password reset, you can ignore this email. Your password won't change."
	>
		<EmailHeading>Reset your password</EmailHeading>
		<EmailText>
			We received a request to reset the password for your Dokploy account.
			Choose a new one with the button below.
		</EmailText>
		<EmailButton href={resetUrl}>Reset password</EmailButton>
		<EmailLinkFallback href={resetUrl} />
	</EmailLayout>
);

export default ResetPasswordEmail;
