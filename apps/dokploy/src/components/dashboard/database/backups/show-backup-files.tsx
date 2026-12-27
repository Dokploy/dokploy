import {
	DatabaseBackup,
	Download,
	FolderOpen,
	Loader2,
	Lock,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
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
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { api } from "~/utils/api";
import { formatBytes } from "./restore-backup";

interface Props {
	backupId: string;
}

export const ShowBackupFiles = ({ backupId }: Props) => {
	const [isOpen, setIsOpen] = useState(false);

	const {
		data: files,
		isLoading,
		isError,
		error,
	} = api.backup.listBackupFilesByBackupId.useQuery(
		{ backupId },
		{ enabled: isOpen },
	);

	const download = api.backup.getDownloadUrl.useMutation({
		onSuccess: ({ url }) => window.location.assign(url),
		onError: (error) => toast.error(error.message),
	});

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<TooltipProvider delayDuration={0}>
				<Tooltip>
					<TooltipTrigger asChild>
						<DialogTrigger asChild>
							<Button
								variant="ghost"
								size="icon-sm"
								className="text-muted-foreground"
								aria-label="Backup files"
							>
								<FolderOpen className="size-3.5" />
							</Button>
						</DialogTrigger>
					</TooltipTrigger>
					<TooltipContent>Backup Files</TooltipContent>
				</Tooltip>
			</TooltipProvider>

			<DialogContent className="overflow-hidden sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>Backup Files</DialogTitle>
					<DialogDescription>
						Files stored in the destination for this backup.
					</DialogDescription>
				</DialogHeader>

				{isError && <AlertBlock type="error">{error.message}</AlertBlock>}

				{isLoading && (
					<div className="flex items-center justify-center py-16">
						<Loader2 className="size-5 animate-spin text-muted-foreground" />
					</div>
				)}

				{!isLoading && !isError && files?.length === 0 && (
					<div className="flex flex-col items-center justify-center gap-3 py-16">
						<DatabaseBackup className="size-8 text-muted-foreground" />
						<span className="text-base text-muted-foreground">
							No backup files found yet
						</span>
					</div>
				)}

				{!isError && !!files?.length && (
					<div className="-mx-6 min-h-0 overflow-y-auto px-6">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>File</TableHead>
									<TableHead>Date</TableHead>
									<TableHead>Size</TableHead>
									<TableHead className="w-16" />
								</TableRow>
							</TableHeader>
							<TableBody>
								{files.map((file) => (
									<TableRow key={file.Name}>
										<TableCell className="font-medium break-all whitespace-normal">
											{file.Name.endsWith(".bin") && (
												<TooltipProvider delayDuration={0}>
													<Tooltip>
														<TooltipTrigger asChild>
															<Lock className="mr-1.5 inline size-3.5 align-[-2px] text-muted-foreground" />
														</TooltipTrigger>
														<TooltipContent>
															Encrypted. Restoring it from Dokploy decrypts it.
														</TooltipContent>
													</Tooltip>
												</TooltipProvider>
											)}
											{file.Name}
										</TableCell>
										<TableCell className="whitespace-nowrap text-sm text-muted-foreground">
											{file.ModTime
												? new Date(file.ModTime).toLocaleString()
												: "—"}
										</TableCell>
										<TableCell className="whitespace-nowrap text-sm text-muted-foreground">
											{formatBytes(file.Size)}
										</TableCell>
										<TableCell>
											<Button
												aria-label="Download backup"
												variant="ghost"
												size="icon"
												className="size-8"
												disabled={download.isPending}
												onClick={() =>
													download.mutate({ backupId, fileName: file.Name })
												}
											>
												{download.isPending &&
												download.variables?.fileName === file.Name ? (
													<Loader2 className="size-4 animate-spin" />
												) : (
													<Download className="size-4" />
												)}
											</Button>
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
};
