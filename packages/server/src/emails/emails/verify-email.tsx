import {
	EmailButton,
	EmailHeading,
	EmailLayout,
	EmailLinkFallback,
	EmailText,
} from "../components";

export type TemplateProps = {
	userName: string;
	verificationUrl: string;
};

export const VerifyEmailTemplate = ({
	userName = "User",
	verificationUrl = "https://app.dokploy.com/verify",
}: TemplateProps) => (
	<EmailLayout
		preview="Verify your email address to get started with Dokploy"
		footer="If you didn't create a Dokploy account, you can ignore this email."
	>
		<EmailHeading>Verify your email</EmailHeading>
		<EmailText>
			Hello {userName}, thanks for signing up for Dokploy. Verify your email
			address to activate your account.
		</EmailText>
		<EmailButton href={verificationUrl}>Verify email</EmailButton>
		<EmailLinkFallback href={verificationUrl} />
	</EmailLayout>
);

export default VerifyEmailTemplate;
