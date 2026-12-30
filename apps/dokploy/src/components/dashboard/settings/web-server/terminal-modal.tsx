import { SquareTerminal } from "lucide-react";
import type React from "react";
import { lazy, Suspense, useEffect, useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";
import LocalServerConfig from "./local-server-config";

const Terminal = lazy(() =>
	import("./terminal").then((e) => ({ default: e.Terminal })),
);

const getTerminalKey = () => {
	return `terminal-${Date.now()}`;
};

interface Props {
	children?: React.ReactNode;
	serverId: string;
	asButton?: boolean;
	defaultOpen?: boolean;
}

export const TerminalModal = ({
	children,
	serverId,
	asButton = false,
	defaultOpen = false,
}: Props) => {
	const [terminalKey, setTerminalKey] = useState<string>(() =>
		getTerminalKey(),
	);
	const [isOpen, setIsOpen] = useState(defaultOpen);

	useEffect(() => {
		if (defaultOpen) setIsOpen(true);
	}, [defaultOpen]);
	const isLocalServer = serverId === "local";

	const { data } = api.server.one.useQuery(
		{
			serverId,
		},
		{ enabled: !!serverId && !isLocalServer },
	);

	const handleLocalServerConfigSave = () => {
		// Rerender Terminal component to reconnect using new component key when saving local server config
		setTerminalKey(getTerminalKey());
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			{asButton ? (
				<DialogTrigger asChild>{children}</DialogTrigger>
			) : (
				<DropdownMenuItem
					className="w-full cursor-pointer"
					onSelect={(e) => {
						e.preventDefault();
						setIsOpen(true);
					}}
				>
					<SquareTerminal />
					{children}
				</DropdownMenuItem>
			)}
			<DialogContent
				className="sm:max-w-7xl"
				onEscapeKeyDown={(event) => event.preventDefault()}
			>
				<DialogHeader className="flex flex-col gap-1">
					<DialogTitle>Terminal ({data?.name ?? serverId})</DialogTitle>
					<DialogDescription>Easy way to access the server</DialogDescription>
				</DialogHeader>

				{isLocalServer && (
					<LocalServerConfig onSave={handleLocalServerConfigSave} />
				)}

				<div className="flex flex-col gap-4 h-[552px]">
					<Suspense>
						<Terminal
							id="terminal"
							key={terminalKey}
							serverId={serverId}
							title={
								isLocalServer
									? "Dokploy server — ssh"
									: `${data?.username ?? "root"}@${data?.ipAddress ?? serverId} — ssh`
							}
						/>
					</Suspense>
				</div>
			</DialogContent>
		</Dialog>
	);
};
