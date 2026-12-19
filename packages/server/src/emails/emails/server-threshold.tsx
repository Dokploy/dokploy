import {
	EmailCallout,
	EmailDetails,
	EmailHeading,
	EmailLayout,
	EmailStatus,
	EmailText,
} from "../components";

export type TemplateProps = {
	serverName: string;
	type: "CPU" | "Memory";
	value: string;
	threshold: string;
	message: string;
	date: string;
};

export const ServerThresholdEmail = ({
	serverName = "my-server",
	type = "CPU",
	value = "95.00",
	threshold = "90.00",
	message = "Resource usage exceeded the configured threshold",
	date = "2023-05-01T00:00:00.000Z",
}: TemplateProps) => (
	<EmailLayout
		preview={`${type} usage on ${serverName} is above ${threshold}%`}
	>
		<EmailStatus tone="warning">{type} alert</EmailStatus>
		<EmailHeading>{serverName}</EmailHeading>
		<EmailText>
			{type} usage on <strong>{serverName}</strong> went above the threshold you
			configured.
		</EmailText>
		<EmailDetails
			rows={[
				{ label: "Current", value: `${value}%` },
				{ label: "Threshold", value: `${threshold}%` },
				{ label: "Date", value: date },
			]}
		/>
		<EmailCallout tone="warning">{message}</EmailCallout>
	</EmailLayout>
);

export default ServerThresholdEmail;
