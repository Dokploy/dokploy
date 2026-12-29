import {
	EmailDetails,
	EmailHeading,
	EmailLayout,
	EmailStatus,
	EmailText,
} from "../components";

export type TemplateProps = {
	date: string;
};

export const DokployRestartEmail = ({
	date = "2023-05-01T00:00:00.000Z",
}: TemplateProps) => (
	<EmailLayout preview="Your Dokploy server was restarted">
		<EmailStatus tone="success">Server restarted</EmailStatus>
		<EmailHeading>Dokploy is back online</EmailHeading>
		<EmailText>
			Your Dokploy server was restarted and is running again.
		</EmailText>
		<EmailDetails rows={[{ label: "Date", value: date }]} />
	</EmailLayout>
);

export default DokployRestartEmail;
