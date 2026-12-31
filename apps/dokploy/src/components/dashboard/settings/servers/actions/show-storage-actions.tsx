import {
	Box,
	ChevronDown,
	FileDiff,
	Hammer,
	HardDrive,
	Image,
	Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";

interface Props {
	serverId?: string;
}
export const ShowStorageActions = ({ serverId }: Props) => {
	const cleanAll = api.settings.cleanAll.useMutation();
	const cleanDockerBuilder = api.settings.cleanDockerBuilder.useMutation();
	const cleanUnusedImages = api.settings.cleanUnusedImages.useMutation();
	const cleanUnusedVolumes = api.settings.cleanUnusedVolumes.useMutation();
	const cleanStoppedContainers =
		api.settings.cleanStoppedContainers.useMutation();
	const cleanPatchRepos = api.patch.cleanPatchRepos.useMutation();

	const actions = [
		{
			label: "Clean unused images",
			icon: Image,
			description: "Removes every image not used by a container.",
			mutation: cleanUnusedImages,
			success: "Cleaned images",
			error: "Error cleaning images",
		},
		{
			label: "Clean unused volumes",
			icon: HardDrive,
			description:
				"Removes every volume not attached to a container. Data stored in those volumes is lost.",
			mutation: cleanUnusedVolumes,
			success: "Cleaned volumes",
			error: "Error cleaning volumes",
		},
		{
			label: "Clean stopped containers",
			icon: Box,
			description: "Removes every stopped container.",
			mutation: cleanStoppedContainers,
			success: "Stopped containers cleaned",
			error: "Error cleaning stopped containers",
		},
		{
			label: "Clean Patch Caches",
			icon: FileDiff,
			description: "Removes the cached repositories used to apply patches.",
			mutation: cleanPatchRepos,
			success: "Cleaned Patch Caches",
			error: "Error cleaning Patch Caches",
		},
		{
			label: "Clean Docker Builder & System",
			icon: Hammer,
			description: "Removes the build cache and prunes unused Docker data.",
			mutation: cleanDockerBuilder,
			success: "Cleaned Docker Builder",
			error: "Error cleaning Docker Builder",
		},
		{
			label: "Clean all",
			icon: Trash2,
			description:
				"Removes unused images, volumes, stopped containers and the build cache. Data in unused volumes is lost.",
			mutation: cleanAll,
			success: "Cleaning in progress... Please wait",
			error: "Error cleaning all",
		},
	];

	const isPending = actions.some((action) => action.mutation.isPending);

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild disabled={isPending}>
				<Button isLoading={isPending} variant="outline">
					Space
					<ChevronDown className="opacity-60" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-64" align="end" collisionPadding={32}>
				<DropdownMenuLabel>Actions</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuGroup>
					{actions.map((action) => (
						<DialogAction
							key={action.label}
							title={`${action.label}?`}
							description={action.description}
							type="destructive"
							onClick={async () => {
								await action.mutation
									.mutateAsync({ serverId })
									.then(() => {
										toast.success(action.success);
									})
									.catch(() => {
										toast.error(action.error);
									});
							}}
						>
							<DropdownMenuItem
								className="w-full cursor-pointer"
								onSelect={(e) => e.preventDefault()}
							>
								<action.icon />
								<span>{action.label}</span>
							</DropdownMenuItem>
						</DialogAction>
					))}
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
