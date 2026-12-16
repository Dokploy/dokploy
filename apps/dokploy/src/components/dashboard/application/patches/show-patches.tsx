import { FileDiff, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { EditPatchDialog } from "./edit-patch-dialog";
import { PatchEditor } from "./patch-editor";

interface Props {
	id: string;
	type: "application" | "compose";
}

export const ShowPatches = ({ id, type }: Props) => {
	const [selectedFile, setSelectedFile] = useState<string | null>(null);
	const [repoPath, setRepoPath] = useState<string | null>(null);
	const [isLoadingRepo, setIsLoadingRepo] = useState(false);

	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEdit = !!permissions?.service.create;

	const { data: patches, isPending: isPatchesLoading } =
		api.patch.byEntityId.useQuery({ id, type }, { enabled: !!id });

	const ensureRepo = api.patch.ensureRepo.useMutation();

	const togglePatch = api.patch.toggleEnabled.useMutation();

	const { mutateAsync: deletePatch } = api.patch.delete.useMutation();

	const handleCloseEditor = () => {
		setSelectedFile(null);
		setRepoPath(null);
	};

	if (repoPath) {
		return (
			<PatchEditor
				id={id}
				type={type}
				repoPath={repoPath || ""}
				onClose={handleCloseEditor}
			/>
		);
	}

	const handleOpenEditor = async () => {
		setIsLoadingRepo(true);
		await ensureRepo
			.mutateAsync({ id, type })
			.then((result) => {
				setRepoPath(result);
			})
			.catch((err) => {
				toast.error(err.message);
			})
			.finally(() => {
				setIsLoadingRepo(false);
			});
	};

	const createButton = canEdit && (
		<Button size="xs" onClick={handleOpenEditor} isLoading={isLoadingRepo}>
			<Plus className="size-3.5" />
			Create patch
		</Button>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Patches</CardTitle>
				{!!patches?.length && createButton}
			</CardHeader>
			<CardContent>
				{isPatchesLoading ? (
					<ListLoader rows={2} />
				) : !patches?.length ? (
					<EmptyState
						icon={FileDiff}
						title="No patches"
						description="Change files in the repository at build time without committing them."
						action={createButton}
					/>
				) : (
					<RowList>
						{patches.map((patch) => (
							<Row
								key={patch.patchId}
								dimmed={!patch.enabled}
								title={
									<>
										<span className="truncate font-mono text-[13px]">
											{patch.filePath}
										</span>
										<span
											className={cn(
												"shrink-0 text-xs font-normal",
												PATCH_TONE[patch.type],
											)}
										>
											{patch.type}
										</span>
									</>
								}
								actions={
									<>
										{canEdit && patch.type !== "delete" && (
											<EditPatchDialog
												patchId={patch.patchId}
												entityId={id}
												type={type}
											/>
										)}
										{permissions?.service.delete && (
											<DialogAction
												title="Delete patch"
												description={`The patch for ${patch.filePath} will no longer be applied.`}
												type="destructive"
												onClick={async () => {
													await deletePatch({ patchId: patch.patchId })
														.then(() => {
															toast.success("Patch deleted");
															utils.patch.byEntityId.invalidate({ id, type });
														})
														.catch((err) => {
															toast.error(err.message);
														});
												}}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground hover:text-destructive"
													aria-label="Delete patch"
												>
													<Trash2 className="size-3.5" />
												</Button>
											</DialogAction>
										)}
										<Switch
											className="ml-1"
											disabled={!canEdit}
											checked={patch.enabled}
											aria-label={
												patch.enabled ? "Disable patch" : "Enable patch"
											}
											onCheckedChange={(checked) => {
												togglePatch
													.mutateAsync({
														patchId: patch.patchId,
														enabled: checked,
													})
													.then(() => {
														utils.patch.byEntityId.invalidate({ id, type });
													})
													.catch((err) => {
														toast.error(err.message);
													});
											}}
										/>
									</>
								}
							/>
						))}
					</RowList>
				)}
			</CardContent>
		</Card>
	);
};

const PATCH_TONE: Record<string, string> = {
	create: "text-green-600 dark:text-green-500",
	update: "text-muted-foreground",
	delete: "text-destructive",
};
