import {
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
	volumeName: string;
	serviceType:
		| "application"
		| "postgres"
		| "mysql"
		| "mongodb"
		| "mariadb"
		| "redis"
		| "compose"
		| "libsql";
	type: "error" | "success";
	errorMessage?: string;
	backupSize?: string;
	date: string;
};

export const VolumeBackupEmail = ({
	projectName = "dokploy",
	applicationName = "frontend",
	volumeName = "app-data",
	serviceType = "application",
	type = "success",
	errorMessage,
	backupSize,
	date = "2023-05-01T00:00:00.000Z",
}: TemplateProps) => {
	const success = type === "success";
	return (
		<EmailLayout
			preview={`Volume backup for ${applicationName} ${success ? "succeeded" : "failed"}`}
		>
			<EmailStatus tone={success ? "success" : "error"}>
				{success ? "Backup succeeded" : "Backup failed"}
			</EmailStatus>
			<EmailHeading>{applicationName}</EmailHeading>
			<EmailText>
				{success
					? "The volume backup finished successfully."
					: "The volume backup failed. Check the error below."}
			</EmailText>
			<EmailDetails
				rows={[
					{ label: "Project", value: projectName },
					{ label: "Service", value: applicationName },
					{ label: "Service type", value: serviceType },
					{ label: "Volume", value: volumeName },
					...(backupSize ? [{ label: "Size", value: backupSize }] : []),
					{ label: "Date", value: date },
				]}
			/>
			{!success && (
				<>
					<EmailLabel>Error</EmailLabel>
					<EmailCode>{errorMessage || "Error message not provided"}</EmailCode>
				</>
			)}
		</EmailLayout>
	);
};

export default VolumeBackupEmail;
