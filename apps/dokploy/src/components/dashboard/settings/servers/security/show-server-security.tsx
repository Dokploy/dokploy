import { useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { TabIndicator } from "~/components/ui/tab-indicator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { api } from "~/utils/api";
import { ActivityTab } from "./activity-tab";
import { ExposedPortsTab } from "./exposed-ports-tab";
import { Fail2banTab } from "./fail2ban-tab";
import { SshTab } from "./ssh-tab";
import { UpdatesTab } from "./updates-tab";

interface Props {
	serverId: string;
	children: React.ReactNode;
}

const SUB_LIST =
	"relative isolate h-auto max-w-full justify-start gap-1 bg-transparent p-0";
const SUB_TRIGGER =
	"h-7 flex-none px-2.5 text-[13px] font-normal data-active:bg-foreground/10 data-active:shadow-none dark:data-active:border-transparent dark:data-active:bg-foreground/10";

export const ServerSecurityTabs = ({ serverId }: { serverId: string }) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEdit = !!permissions?.server.create;

	return (
		<Tabs defaultValue="fail2ban" className="w-full">
			<TabsList className={SUB_LIST}>
				<TabsTrigger className={SUB_TRIGGER} value="fail2ban">
					Fail2ban
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="ports">
					Exposed ports
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="ssh">
					SSH
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="updates">
					Updates
				</TabsTrigger>
				<TabsTrigger className={SUB_TRIGGER} value="activity">
					Activity
				</TabsTrigger>
				<TabIndicator variant="pill" />
			</TabsList>
			<TabsContent value="fail2ban">
				<Fail2banTab serverId={serverId} canEdit={canEdit} />
			</TabsContent>
			<TabsContent value="ports">
				<ExposedPortsTab serverId={serverId} />
			</TabsContent>
			<TabsContent value="ssh">
				<SshTab serverId={serverId} canEdit={canEdit} />
			</TabsContent>
			<TabsContent value="updates">
				<UpdatesTab serverId={serverId} />
			</TabsContent>
			<TabsContent value="activity">
				<ActivityTab serverId={serverId} canEdit={canEdit} />
			</TabsContent>
		</Tabs>
	);
};

export const ShowServerSecurity = ({ serverId, children }: Props) => {
	const [isOpen, setIsOpen] = useState(false);

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent
				className="sm:max-w-5xl max-h-[90vh] overflow-y-auto"
				onCloseAutoFocus={(e) => e.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle>Server security</DialogTitle>
				</DialogHeader>
				{isOpen && <ServerSecurityTabs serverId={serverId} />}
			</DialogContent>
		</Dialog>
	);
};
