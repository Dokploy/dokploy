import {
	EmailDetails,
	EmailHeading,
	EmailLayout,
	EmailStatus,
	EmailText,
} from "../components";

export type TemplateProps = {
	message: string;
	date: string;
};

export const DockerCleanupEmail = ({
	message = "Docker cleanup for dokploy",
	date = "2023-05-01T00:00:00.000Z",
}: TemplateProps) => (
	<EmailLayout preview="Docker cleanup finished">
		<EmailStatus tone="success">Cleanup finished</EmailStatus>
		<EmailHeading>Docker cleanup</EmailHeading>
		<EmailText>
			Unused Docker images, containers and build cache were removed.
		</EmailText>
		<EmailDetails
			rows={[
				{ label: "Message", value: message },
				{ label: "Date", value: date },
			]}
		/>
	</EmailLayout>
);

export default DockerCleanupEmail;
