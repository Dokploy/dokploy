import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { AddApplication } from "~/components/dashboard/project/add-application";
import { AddCompose } from "~/components/dashboard/project/add-compose";
import { AddDatabase } from "~/components/dashboard/project/add-database";
import { AddImport } from "~/components/dashboard/project/add-import";
import { AddKubernetes } from "~/components/dashboard/project/add-kubernetes";
import { AddTemplate } from "~/components/dashboard/project/add-template";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";

interface Props {
	environmentId: string;
	projectName?: string;
	align?: "start" | "center" | "end";
}

export const CreateServiceMenu = ({
	environmentId,
	projectName,
	align = "end",
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [open, setOpen] = useState(false);
	const close = () => setOpen(false);
	if (!permissions?.service.create) return null;

	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger asChild>
				<Button className="h-9 gap-2 px-4 font-semibold">
					<PlusIcon className="size-4" />
					Create
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align={align} className="w-60 space-y-1">
				<DropdownMenuLabel className="app-label">New service</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<AddApplication
					environmentId={environmentId}
					projectName={projectName}
					onClose={close}
				/>
				{permissions.kubernetes.read && (
					<AddKubernetes environmentId={environmentId} onClose={close} />
				)}
				<AddDatabase
					environmentId={environmentId}
					projectName={projectName}
					onClose={close}
				/>
				<AddCompose
					environmentId={environmentId}
					projectName={projectName}
					onClose={close}
				/>
				<AddTemplate environmentId={environmentId} onClose={close} />
				<AddImport
					environmentId={environmentId}
					projectName={projectName}
					onClose={close}
				/>
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
