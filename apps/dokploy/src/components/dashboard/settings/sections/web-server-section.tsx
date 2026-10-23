import { ShowBackups } from "~/components/dashboard/database/backups/show-backups";
import { DomainDefaults } from "~/components/dashboard/settings/domain-defaults";
import { WebDomain } from "~/components/dashboard/settings/web-domain";
import { WebServer } from "~/components/dashboard/settings/web-server";
import { api } from "~/utils/api";

export function WebServerSection() {
	const { data: user } = api.user.get.useQuery();

	return (
		<div className="flex flex-col gap-4">
			<WebDomain />
			<WebServer />
			<DomainDefaults />
			<ShowBackups
				id={user?.userId ?? ""}
				databaseType="web-server"
				backupType="database"
			/>
		</div>
	);
}
