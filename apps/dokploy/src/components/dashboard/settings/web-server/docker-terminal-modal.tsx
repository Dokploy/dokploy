import { Loader2, X } from "lucide-react";
import type React from "react";
import { lazy, Suspense, useEffect, useState } from "react";
import { resolveContainerSelection } from "~/components/dashboard/docker/logs/utils";
import { Badge } from "~/components/ui/badge";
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
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { badgeStateColor } from "../../application/logs/show";

const Terminal = lazy(() =>
	import("~/components/dashboard/docker/terminal/docker-terminal").then(
		(e) => ({ default: e.DockerTerminal }),
	),
);

interface Props {
	appName: string;
	children?: React.ReactNode;
	serverId?: string;
	appType?: "stack" | "docker-compose";
	serviceId?: string;
}

const ContainerTerminal = ({
	appName,
	serverId,
	appType,
	serviceId,
}: Omit<Props, "children">) => {
	const [containerId, setContainerId] = useState<string | undefined>();
	const { data, isPending, isFetchedAfterMount } =
		api.docker.getContainersByAppNameMatch.useQuery(
			{
				appName,
				appType,
				serverId,
			},
			{
				enabled: !!appName,
				staleTime: 0,
			},
		);

	// The list refetches while the terminal is open (window focus, polling in other views).
	// Changing the container ends the shell, so only do it when that container is gone.
	useEffect(() => {
		if (isFetchedAfterMount && data && data.length > 0) {
			setContainerId((currentContainerId) =>
				resolveContainerSelection(currentContainerId, data),
			);
		}
	}, [data, isFetchedAfterMount]);

	return (
		<>
			<Select
				onValueChange={setContainerId}
				value={containerId}
				// Until the first fetch ends, the list is cached and may have removed containers.
				disabled={!isFetchedAfterMount}
			>
				<SelectTrigger>
					{isPending ? (
						<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground">
							<span>Loading...</span>
							<Loader2 className="animate-spin size-4" />
						</div>
					) : (
						<SelectValue placeholder="Select a container" />
					)}
				</SelectTrigger>
				<SelectContent>
					<SelectGroup>
						{data?.map((container) => (
							<SelectItem
								key={container.containerId}
								value={container.containerId}
							>
								{container.name} ({container.containerId}){" "}
								<Badge variant={badgeStateColor(container.state)}>
									{container.state}
								</Badge>
							</SelectItem>
						))}
						<SelectLabel>Containers ({data?.length})</SelectLabel>
					</SelectGroup>
				</SelectContent>
			</Select>
			<Suspense>
				<Terminal
					serverId={serverId || ""}
					id="terminal"
					containerId={containerId || "select-a-container"}
					serviceId={serviceId}
				/>
			</Suspense>
		</>
	);
};

export const DockerTerminalModal = ({
	children,
	appName,
	serverId,
	appType,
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
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent
				className="max-h-[85vh] sm:max-w-7xl"
				onEscapeKeyDown={(event) => event.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle>Terminal</DialogTitle>
					<DialogDescription>
						Open a shell in one of this service's containers.
					</DialogDescription>
				</DialogHeader>
				<ContainerTerminal
					appName={appName}
					appType={appType}
					serverId={serverId}
					serviceId={serviceId}
				/>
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
