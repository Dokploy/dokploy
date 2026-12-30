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
	type: "CPU" | "Memory" | "Disk";
	resolved?: boolean;
	value: string;
	threshold: string;
	message: string;
	date: string;
};

export const ServerThresholdEmail = ({
	serverName = "my-server",
	type = "CPU",
	resolved = false,
	value = "95.00",
	threshold = "90.00",
	message = "Resource usage exceeded the configured threshold",
	date = "2023-05-01T00:00:00.000Z",
}: TemplateProps) => (
	<EmailLayout
		preview={`${type} usage on ${serverName} ${resolved ? "recovered" : `is above ${threshold}%`}`}
	>
		<EmailStatus tone={resolved ? "success" : "warning"}>
			{type} {resolved ? "recovered" : "alert"}
		</EmailStatus>
		<EmailHeading>{serverName}</EmailHeading>
		<EmailText>
			{type} usage on <strong>{serverName}</strong>{" "}
			{resolved ? "returned to or below" : "went above"} the configured
			threshold.
		</EmailText>
		<EmailDetails
			rows={[
				{ label: "Current", value: `${value}%` },
				{ label: "Threshold", value: `${threshold}%` },
				{ label: "Date", value: date },
			]}
		/>
		<EmailCallout tone={resolved ? "success" : "warning"}>
			{message}
		</EmailCallout>
	</EmailLayout>
);

export default ServerThresholdEmail;
