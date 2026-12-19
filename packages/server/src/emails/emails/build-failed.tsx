import {
	EmailButton,
	EmailCode,
	EmailDetails,
	EmailHeading,
	EmailLabel,
	EmailLayout,
	EmailStatus,
	EmailText,
} from "../components";

export type TemplateProps = {
	projectName: string;
	applicationName: string;
	applicationType: string;
	errorMessage: string;
	buildLink: string;
	date: string;
};

export const BuildFailedEmail = ({
	projectName = "dokploy",
	applicationName = "frontend",
	applicationType = "application",
	errorMessage = "Error array.length is not a function",
	buildLink = "https://dokploy.com/projects/dokploy-test/applications/dokploy-test",
	date = "2023-05-01T00:00:00.000Z",
}: TemplateProps) => (
	<EmailLayout preview={`Build failed for ${applicationName}`}>
		<EmailStatus tone="error">Build failed</EmailStatus>
		<EmailHeading>{applicationName}</EmailHeading>
		<EmailText>
			The latest build for <strong>{applicationName}</strong> failed. Check the
			error below or open the build logs.
		</EmailText>
		<EmailDetails
			rows={[
				{ label: "Project", value: projectName },
				{ label: "Service", value: applicationName },
				{ label: "Type", value: applicationType },
				{ label: "Date", value: date },
			]}
		/>
		<EmailLabel>Error</EmailLabel>
		<EmailCode>{errorMessage}</EmailCode>
		<EmailButton href={buildLink}>View build</EmailButton>
	</EmailLayout>
);

export default BuildFailedEmail;
