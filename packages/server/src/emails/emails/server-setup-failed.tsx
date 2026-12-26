import { Section, Text } from "@react-email/components";
import {
	EmailButton,
	EmailCallout,
	EmailHeading,
	EmailLabel,
	EmailLayout,
	EmailText,
} from "../components";

export type TemplateProps = {
	userName: string;
	title: string;
	body: string;
	fix: string[];
	returnUrl: string;
};

export const ServerSetupFailedEmail = ({
	userName = "User",
	title = "This server has less than 2 GB of RAM",
	body = "Dokploy needs 2 GB of RAM and 30 GB of disk to build and run apps, so the command stopped before installing anything.",
	fix = [
		"Resize the server to at least 2 GB of RAM in your provider's dashboard.",
		"Wait for the resize to finish, then open the console as root.",
		"Run the same command again.",
	],
	returnUrl = "https://app.dokploy.com/onboarding",
}: TemplateProps) => (
	<EmailLayout
		preview={`Server setup stopped: ${title}`}
		footer="You're receiving this because a server setup you started in Dokploy Cloud didn't finish."
	>
		<EmailHeading>Your server setup stopped</EmailHeading>
		<EmailText>
			Hello {userName}, one check failed while connecting your server to
			Dokploy. Here's what happened and how to fix it.
		</EmailText>
		<EmailCallout tone="error" title={title}>
			{body}
		</EmailCallout>
		<EmailLabel>How to fix it</EmailLabel>
		<Section className="mb-[20px]">
			{fix.map((step, index) => (
				<Text
					key={step}
					className="text-[#52525b] text-[14px] leading-[22px] m-0 mb-[6px]"
				>
					{index + 1}. {step}
				</Text>
			))}
		</Section>
		<EmailButton href={returnUrl}>Back to server setup</EmailButton>
	</EmailLayout>
);

export default ServerSetupFailedEmail;
