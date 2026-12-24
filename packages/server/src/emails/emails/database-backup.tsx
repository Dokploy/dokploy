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
	databaseType: "postgres" | "mysql" | "mongodb" | "mariadb" | "libsql";
	type: "error" | "success";
	errorMessage?: string;
	date: string;
};

export const DatabaseBackupEmail = ({
	projectName = "dokploy",
	applicationName = "frontend",
	databaseType = "postgres",
	type = "success",
	errorMessage,
	date = "2023-05-01T00:00:00.000Z",
}: TemplateProps) => {
	const success = type === "success";
	return (
		<EmailLayout
			preview={`Database backup for ${applicationName} ${success ? "succeeded" : "failed"}`}
		>
			<EmailStatus tone={success ? "success" : "error"}>
				{success ? "Backup succeeded" : "Backup failed"}
			</EmailStatus>
			<EmailHeading>{applicationName}</EmailHeading>
			<EmailText>
				{success
					? "The database backup finished successfully."
					: "The database backup failed. Check the error below."}
			</EmailText>
			<EmailDetails
				rows={[
					{ label: "Project", value: projectName },
					{ label: "Database", value: applicationName },
					{ label: "Type", value: databaseType },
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

export default DatabaseBackupEmail;
