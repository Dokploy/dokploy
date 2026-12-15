import { useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import { ShowStorageActions } from "./show-storage-actions";
import { ShowTraefikActions } from "./show-traefik-actions";
import { ToggleDockerCleanup } from "./toggle-docker-cleanup";

interface Props {
	serverId: string;
	children?: React.ReactNode;
}

export const ShowServerActions = ({ serverId, children }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			{children ? (
				<DialogTrigger asChild>{children}</DialogTrigger>
			) : (
				<DialogTrigger asChild>
					<DropdownMenuItem
						className="w-full cursor-pointer"
						onSelect={(e) => {
							e.preventDefault();
						}}
					>
						View Actions
					</DropdownMenuItem>
				</DialogTrigger>
			)}
			<DialogContent
				className="sm:max-w-xl"
				onCloseAutoFocus={(e) => e.preventDefault()}
			>
				<DialogTitle>Server actions</DialogTitle>

				<div className="grid grid-cols-2 w-full gap-4">
					<ShowTraefikActions serverId={serverId} />
					<ShowStorageActions serverId={serverId} />
					<ToggleDockerCleanup serverId={serverId} />
				</div>
			</DialogContent>
		</Dialog>
	);
};
