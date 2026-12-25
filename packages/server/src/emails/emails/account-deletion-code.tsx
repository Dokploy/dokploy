import { Section, Text } from "@react-email/components";
import { EmailHeading, EmailLayout, EmailText } from "../components";

export type TemplateProps = {
	userName: string;
	code: string;
	expiresInMinutes: number;
};

export const AccountDeletionCodeTemplate = ({
	userName = "User",
	code = "123456",
	expiresInMinutes = 10,
}: TemplateProps) => (
	<EmailLayout
		preview={`${code} is your account deletion code`}
		footer="If you didn't request this, someone else may have access to your account. Change your password and contact Dokploy support."
	>
		<EmailHeading>Confirm your account deletion</EmailHeading>
		<EmailText>
			Hello {userName}, we received a request to permanently delete your Dokploy
			account. Enter this code to confirm it.
		</EmailText>
		<Section className="bg-[#fafafa] border border-solid border-[#e4e4e7] rounded-lg py-[16px] mb-[20px] text-center">
			<Text className="text-[#09090b] text-[28px] leading-[32px] font-semibold tracking-[0.3em] font-mono m-0">
				{code}
			</Text>
		</Section>
		<EmailText>
			The code expires in {expiresInMinutes} minutes. Once confirmed, your
			subscriptions are cancelled and every organization you own is deleted.
			This can't be undone.
		</EmailText>
	</EmailLayout>
);

export default AccountDeletionCodeTemplate;
