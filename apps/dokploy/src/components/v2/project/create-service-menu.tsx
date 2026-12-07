import { PlusIcon } from "lucide-react";
import { AddApplication } from "~/components/dashboard/project/add-application";
import { AddCompose } from "~/components/dashboard/project/add-compose";
import { AddDatabase } from "~/components/dashboard/project/add-database";
import { AddImport } from "~/components/dashboard/project/add-import";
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
	if (!permissions?.service.create) return null;

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button className="h-9 gap-2 px-4 font-semibold">
					<PlusIcon className="size-4" />
					Create
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align={align} className="w-60 space-y-1">
				<DropdownMenuLabel className="v2-label">New service</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<AddApplication
					environmentId={environmentId}
					projectName={projectName}
				/>
				<AddDatabase environmentId={environmentId} projectName={projectName} />
				<AddCompose environmentId={environmentId} projectName={projectName} />
				<AddTemplate environmentId={environmentId} />
				<AddImport environmentId={environmentId} projectName={projectName} />
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
