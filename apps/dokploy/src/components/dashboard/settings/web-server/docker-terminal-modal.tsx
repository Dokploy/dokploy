import { Loader2, X } from "lucide-react";
import type React from "react";
import { lazy, Suspense, useEffect, useState } from "react";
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

export const DockerTerminalModal = ({
	children,
	appName,
	serverId,
	appType,
	serviceId,
}: Props) => {
	const [containerId, setContainerId] = useState<string | undefined>();
	const [mainDialogOpen, setMainDialogOpen] = useState(false);
	const { data, isPending, isFetching } =
		api.docker.getContainersByAppNameMatch.useQuery(
			{
				appName,
				appType,
				serverId,
			},
			{
				enabled: !!appName && mainDialogOpen,
				staleTime: 0,
			},
		);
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

	useEffect(() => {
		if (data && data?.length > 0) {
			setContainerId(data[0]?.containerId);
		}
	}, [data]);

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
				<Select onValueChange={setContainerId} value={containerId}>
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
						containerId={
							isFetching ? undefined : containerId || "select-a-container"
						}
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
								<X />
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
