import { SquareTerminal, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";

const Terminal = lazy(() =>
	import("./docker-terminal").then((e) => ({ default: e.DockerTerminal })),
);

interface Props {
	containerId: string;
	serverId?: string;
	children?: React.ReactNode;
	serviceId?: string;
}

export const DockerTerminalModal = ({
	children,
	containerId,
	serverId,
	serviceId,
}: Props) => {
	const [mainDialogOpen, setMainDialogOpen] = useState(false);
	const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);

	const handleMainDialogOpenChange = (open: boolean) => {
		if (!open) {
			setConfirmDialogOpen(true);
		} else {
			setMainDialogOpen(true);
		}
	};

	const handleConfirm = () => {
		setConfirmDialogOpen(false);
		setMainDialogOpen(false);
	};

	const handleCancel = () => {
		setConfirmDialogOpen(false);
	};
	return (
		<Dialog open={mainDialogOpen} onOpenChange={handleMainDialogOpenChange}>
			<DialogTrigger asChild>
				<DropdownMenuItem
					className="w-full cursor-pointer"
					onSelect={(e) => e.preventDefault()}
				>
					<SquareTerminal />
					{children}
				</DropdownMenuItem>
			</DialogTrigger>
			<DialogContent
				className="sm:max-w-7xl"
				onEscapeKeyDown={(event) => event.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle>Terminal</DialogTitle>
					<DialogDescription>
						Open a shell inside this container.
					</DialogDescription>
				</DialogHeader>

				<Suspense>
					<Terminal
						id="terminal"
						containerId={containerId}
						serverId={serverId || ""}
						serviceId={serviceId}
					/>
				</Suspense>
				<Dialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
					<DialogContent onEscapeKeyDown={(event) => event.preventDefault()}>
						<DialogHeader>
							<DialogTitle>Close the terminal?</DialogTitle>
							<DialogDescription>
								The current shell session will end.
							</DialogDescription>
						</DialogHeader>
						<DialogFooter>
							<Button variant="secondary" onClick={handleCancel}>
								Cancel
							</Button>
							<Button onClick={handleConfirm}>
								<X />
								Close
							</Button>
						</DialogFooter>
					</DialogContent>
				</Dialog>
			</DialogContent>
		</Dialog>
	);
};
