import { PlusIcon } from "lucide-react";
import { useState } from "react";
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
	/** Viewport point to open at, for the canvas right-click menu, instead of rendering the Create button. */
	anchor?: { x: number; y: number };
	onClose?: () => void;
}

export const CreateServiceMenu = ({
	environmentId,
	projectName,
	align = "end",
	anchor,
	onClose,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [open, setOpen] = useState(!!anchor);
	const onOpenChange = (next: boolean) => {
		setOpen(next);
		if (!next) onClose?.();
	};
	const close = () => onOpenChange(false);
	if (!permissions?.service.create) return null;

	return (
		<DropdownMenu open={open} onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>
				{anchor ? (
					<span
						aria-hidden
						className="pointer-events-none fixed size-0"
						style={{ left: anchor.x, top: anchor.y }}
					/>
				) : (
					<Button className="h-9 gap-2 px-4 font-semibold">
						<PlusIcon className="size-4" />
						Create
					</Button>
				)}
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align={anchor ? "start" : align}
				sideOffset={anchor ? 0 : undefined}
				className="w-60 space-y-1"
			>
				<DropdownMenuLabel className="app-label">New service</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<AddApplication
					environmentId={environmentId}
					projectName={projectName}
					onClose={close}
				/>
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
