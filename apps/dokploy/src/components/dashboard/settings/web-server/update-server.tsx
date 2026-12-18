import type { IUpdateData } from "@dokploy/server/index";
import {
	ArrowUpRight,
	CheckCircle2,
	Download,
	Loader2,
	RefreshCcw,
	X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ToggleAutoCheckUpdates } from "./toggle-auto-check-updates";
import { UpdateWebServer } from "./update-webserver";

interface Props {
	updateData?: IUpdateData;
	children?: React.ReactNode;
	isOpen?: boolean;
	onOpenChange?: (open: boolean) => void;
}

export const UpdateServer = ({
	updateData,
	children,
	isOpen: isOpenProp,
	onOpenChange: onOpenChangeProp,
}: Props) => {
	const [hasCheckedUpdate, setHasCheckedUpdate] = useState(!!updateData);
	const [isUpdateAvailable, setIsUpdateAvailable] = useState(
		!!updateData?.updateAvailable,
	);
	const { mutateAsync: getUpdateData, isPending } =
		api.settings.getUpdateData.useMutation();
	const { data: dokployVersion } = api.settings.getDokployVersion.useQuery();
	const { data: releaseTag } = api.settings.getReleaseTag.useQuery();
	const [latestVersion, setLatestVersion] = useState(
		updateData?.latestVersion ?? "",
	);
	const [isOpenInternal, setIsOpenInternal] = useState(false);

	const handleCheckUpdates = async () => {
		try {
			const updateData = await getUpdateData();
			const versionToUpdate = updateData.latestVersion || "";
			setHasCheckedUpdate(true);
			setIsUpdateAvailable(updateData.updateAvailable);
			setLatestVersion(versionToUpdate);

			if (updateData.updateAvailable) {
				toast.success(versionToUpdate, {
					description: "New version available!",
				});
			} else {
				toast.info("No updates available");
			}
		} catch (error) {
			console.error("Error checking for updates:", error);
			setHasCheckedUpdate(true);
			setIsUpdateAvailable(false);
			toast.error(
				"An error occurred while checking for updates, please try again.",
			);
		}
	};

	const isOpen = isOpenInternal || isOpenProp;
	const onOpenChange = (open: boolean) => {
		setIsOpenInternal(open);
		onOpenChangeProp?.(open);
	};

	return (
		<Dialog open={isOpen} onOpenChange={onOpenChange}>
			<DialogTrigger asChild>
				{children ? (
					children
				) : (
					<TooltipProvider delayDuration={0}>
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant={updateData ? "outline" : "secondary"}
									size="sm"
									onClick={() => onOpenChange?.(true)}
								>
									<Download className="h-4 w-4 shrink-0" />
									{updateData ? (
										<span className="font-medium truncate group-data-[collapsible=icon]:hidden">
											Update Available
										</span>
									) : (
										<span className="font-medium truncate group-data-[collapsible=icon]:hidden">
											Check for updates
										</span>
									)}
									{updateData && (
										<span className="absolute right-2 flex h-2 w-2 group-data-[collapsible=icon]:hidden">
											<span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-600 opacity-75 dark:bg-green-500" />
											<span className="relative inline-flex rounded-full h-2 w-2 bg-green-600 dark:bg-green-500" />
										</span>
									)}
								</Button>
							</TooltipTrigger>
							{updateData && (
								<TooltipContent side="right" sideOffset={10}>
									<p>Update Available</p>
								</TooltipContent>
							)}
						</Tooltip>
					</TooltipProvider>
				)}
			</DialogTrigger>
			<DialogContent className="gap-0 p-0 sm:max-w-[520px]">
				<DialogHeader className="gap-1.5 p-5 pb-4">
					<DialogTitle>Web Server Update</DialogTitle>
					<DialogDescription>
						Check for new Dokploy releases and update this server.
					</DialogDescription>
				</DialogHeader>

				<div className="flex flex-col gap-4 px-5 pb-5">
					<div className="divide-y divide-border rounded-lg border border-border bg-card">
						<div className="flex items-center justify-between gap-3 px-3.5 py-3">
							<span className="app-label">Current</span>
							<span className="flex items-center gap-2 text-sm font-medium">
								{dokployVersion ?? "—"}
								{(releaseTag === "canary" || releaseTag === "feature") && (
									<span className="rounded-md border border-border px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
										{releaseTag}
									</span>
								)}
							</span>
						</div>
						<div className="flex items-center justify-between gap-3 px-3.5 py-3">
							<span className="app-label">Latest</span>
							{isPending ? (
								<span className="flex items-center gap-2 text-sm text-muted-foreground">
									<Loader2 className="size-3.5 animate-spin" />
									Checking…
								</span>
							) : isUpdateAvailable && latestVersion ? (
								<span className="flex items-center gap-2 text-sm font-medium">
									<span className="rounded-md bg-green-600/10 px-1.5 py-0.5 text-xs font-normal text-green-600 dark:bg-green-500/10 dark:text-green-500">
										New
									</span>
									{latestVersion}
								</span>
							) : hasCheckedUpdate ? (
								<span className="flex items-center gap-1.5 text-sm text-green-600 dark:text-green-500">
									<CheckCircle2 className="size-3.5" />
									Up to date
								</span>
							) : (
								<span className="text-sm text-muted-foreground">
									Not checked yet
								</span>
							)}
						</div>
					</div>

					{isUpdateAvailable && latestVersion ? (
						<p className="text-sm text-muted-foreground">
							Updating brings the latest features and fixes. Review the{" "}
							<a
								href="https://github.com/Dokploy/dokploy/releases"
								target="_blank"
								rel="noopener"
								className="inline-flex items-center gap-0.5 text-foreground underline underline-offset-3 hover:text-foreground/80"
							>
								release notes
								<ArrowUpRight className="size-3" />
							</a>{" "}
							for breaking changes before updating.
						</p>
					) : hasCheckedUpdate && !isPending ? (
						<p className="text-sm text-muted-foreground">
							Your server is running the latest version.
						</p>
					) : (
						<p className="text-sm text-muted-foreground">
							We recommend checking regularly to get the latest features and
							security fixes.
						</p>
					)}
				</div>

				<div className="flex flex-col gap-3 border-t border-border bg-muted/40 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
					<ToggleAutoCheckUpdates disabled={isPending} />
					<div className="flex items-center justify-end gap-2">
						<Button variant="secondary" onClick={() => onOpenChange?.(false)}>
							<X />
							Cancel
						</Button>
						{isUpdateAvailable ? (
							<UpdateWebServer latestVersion={latestVersion} />
						) : (
							<Button onClick={handleCheckUpdates} disabled={isPending}>
								<RefreshCcw
									className={cn("size-4", isPending && "animate-spin")}
								/>
								{isPending ? "Checking" : "Check for updates"}
							</Button>
						)}
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};

export default UpdateServer;
