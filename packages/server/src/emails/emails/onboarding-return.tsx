import { Link, Text } from "@react-email/components";
import {
	EmailButton,
	EmailHeading,
	EmailLabel,
	EmailLayout,
	EmailText,
} from "../components";

export type TemplateProps = {
	userName: string;
	returnUrl: string;
	providers: { name: string; url: string; offer?: string }[];
};

export const OnboardingReturnEmail = ({
	userName = "User",
	returnUrl = "https://app.dokploy.com/onboarding",
	providers = [
		{
			name: "Hostinger",
			url: "https://www.hostinger.com/vps-hosting",
			offer: "20% discount",
		},
		{ name: "Hetzner", url: "https://www.hetzner.com/cloud" },
		{ name: "Contabo", url: "https://contabo.com/en/vps/" },
		{
			name: "DigitalOcean",
			url: "https://www.digitalocean.com",
			offer: "$200 credits",
		},
	],
}: TemplateProps) => (
	<EmailLayout
		preview="Connecting a server takes about 2 minutes"
		footer="You're receiving this because you created a Dokploy Cloud account and haven't connected a server yet."
	>
		<EmailHeading>Connect your server to start deploying</EmailHeading>
		<EmailText>
			Hello {userName}, you created a Dokploy account but haven't connected a
			server yet. It takes about 2 minutes: run one command on the server and
			Dokploy does the rest.
		</EmailText>
		<EmailButton href={returnUrl}>Continue setup</EmailButton>
		<EmailLabel>Still need a server?</EmailLabel>
		<EmailText>
			Any VPS with Ubuntu or Debian, 2 GB of RAM and 30 GB of disk works. These
			work well with Dokploy:
		</EmailText>
		{providers.map((provider) => (
			<Text
				key={provider.name}
				className="text-[#52525b] text-[14px] leading-[22px] m-0"
			>
				<Link href={provider.url} className="text-[#09090b] underline">
					{provider.name}
				</Link>
				{provider.offer && (
					<span className="text-[#71717a]"> · {provider.offer}</span>
				)}
			</Text>
		))}
	</EmailLayout>
);

export default OnboardingReturnEmail;
