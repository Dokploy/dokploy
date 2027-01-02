import {
	EmailButton,
	EmailHeading,
	EmailLayout,
	EmailLinkFallback,
	EmailText,
} from "../components";

interface InvitationEmailProps {
	inviteLink: string;
	toEmail: string;
	organizationName: string;
}

export const InvitationEmail = ({
	inviteLink = "https://app.dokploy.com/invitation?token=123",
	toEmail = "you@example.com",
	organizationName = "an organization",
}: InvitationEmailProps) => (
	<EmailLayout
		preview={`You've been invited to join ${organizationName} on Dokploy`}
		footer={
			<>
				This invitation was sent to {toEmail}. If you weren't expecting it, you
				can ignore this email.
			</>
		}
	>
		<EmailHeading>Join {organizationName} on Dokploy</EmailHeading>
		<EmailText>
			You've been invited to join <strong>{organizationName}</strong> on
			Dokploy. Accept the invitation to start deploying with your team.
		</EmailText>
		<EmailButton href={inviteLink}>Accept invitation</EmailButton>
		<EmailLinkFallback href={inviteLink} />
	</EmailLayout>
);

export default InvitationEmail;
