import { ShowBackups } from "~/components/dashboard/database/backups/show-backups";
import { WebDomain } from "~/components/dashboard/settings/web-domain";
import { WebServer } from "~/components/dashboard/settings/web-server";
import { Card } from "~/components/ui/card";
import { api } from "~/utils/api";

export function WebServerSection() {
	const { data: user } = api.user.get.useQuery();

	return (
		<div className="flex flex-col gap-4">
			<WebDomain />
			<WebServer />
			<Card className="mx-auto w-full max-w-5xl bg-sidebar p-1.5 sm:p-2.5">
				<ShowBackups
					id={user?.userId ?? ""}
					databaseType="web-server"
					backupType="database"
				/>
			</Card>
		</div>
	);
}
