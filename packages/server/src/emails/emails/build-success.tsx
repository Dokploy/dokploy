import {
	EmailButton,
	EmailDetails,
	EmailHeading,
	EmailLayout,
	EmailStatus,
	EmailText,
} from "../components";

export type TemplateProps = {
	projectName: string;
	applicationName: string;
	applicationType: string;
	buildLink: string;
	date: string;
	environmentName: string;
};

export const BuildSuccessEmail = ({
	projectName = "dokploy",
	applicationName = "frontend",
	applicationType = "application",
	buildLink = "https://dokploy.com/projects/dokploy-test/applications/dokploy-test",
	date = "2023-05-01T00:00:00.000Z",
	environmentName = "production",
}: TemplateProps) => (
	<EmailLayout preview={`Build succeeded for ${applicationName}`}>
		<EmailStatus tone="success">Build succeeded</EmailStatus>
		<EmailHeading>{applicationName}</EmailHeading>
		<EmailText>
			The latest build for <strong>{applicationName}</strong> finished and is
			deployed.
		</EmailText>
		<EmailDetails
			rows={[
				{ label: "Project", value: projectName },
				{ label: "Environment", value: environmentName },
				{ label: "Service", value: applicationName },
				{ label: "Type", value: applicationType },
				{ label: "Date", value: date },
			]}
		/>
		<EmailButton href={buildLink}>View build</EmailButton>
	</EmailLayout>
);

export default BuildSuccessEmail;
