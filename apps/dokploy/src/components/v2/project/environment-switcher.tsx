import { ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { api, type RouterOutputs } from "~/utils/api";

interface Props {
	projectId: string;
	environments: RouterOutputs["environment"]["byProjectId"];
	currentId: string;
	onSelect: (environmentId: string) => void;
}

export const EnvironmentSwitcher = ({
	projectId,
	environments,
	currentId,
	onSelect,
}: Props) => {
	const current = environments.find((e) => e.environmentId === currentId);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [isCreateOpen, setIsCreateOpen] = useState(false);

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					aria-label="Switch environment"
					className="inline-flex h-8 items-center gap-2 border border-v2-border bg-v2-surface px-2.5 text-[13px] hover:border-v2-sep hover:bg-v2-hover rounded-md"
				>
					{current?.name}
					<ChevronDown className="size-3 text-v2-muted" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-56">
					{environments.map((environment) => (
						<DropdownMenuItem
							key={environment.environmentId}
							className="h-[34px] gap-2"
							onSelect={() => onSelect(environment.environmentId)}
						>
							<span className="flex-1 truncate">{environment.name}</span>
							{environment.environmentId === currentId && (
								<span className="font-mono-v2 text-[11px] text-v2-faint">
									CURRENT
								</span>
							)}
						</DropdownMenuItem>
					))}
					{permissions?.environment.create && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								className="h-[34px] gap-2 text-v2-muted"
								onSelect={() => setIsCreateOpen(true)}
							>
								<Plus className="size-3.5" />
								New environment
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			<CreateEnvironmentDialog
				projectId={projectId}
				open={isCreateOpen}
				onOpenChange={setIsCreateOpen}
				onCreated={onSelect}
			/>
		</>
	);
};

const CreateEnvironmentDialog = ({
	projectId,
	open,
	onOpenChange,
	onCreated,
}: {
	projectId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreated: (environmentId: string) => void;
}) => {
	const utils = api.useUtils();
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const { mutateAsync, isPending } = api.environment.create.useMutation();

	const close = (next: boolean) => {
		onOpenChange(next);
		if (!next) {
			setName("");
			setDescription("");
		}
	};

	const onSubmit = async (event: React.FormEvent) => {
		event.preventDefault();
		await mutateAsync({
			projectId,
			name: name.trim(),
			description: description.trim() || undefined,
		})
			.then((environment) => {
				toast.success("Environment created");
				utils.environment.byProjectId.invalidate({ projectId });
				utils.project.all.invalidate();
				close(false);
				onCreated(environment.environmentId);
			})
			.catch((error) => toast.error(error.message));
	};

	return (
		<Dialog open={open} onOpenChange={close}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>New environment</DialogTitle>
					<DialogDescription>
						A separate set of services and variables, like staging or preview.
					</DialogDescription>
				</DialogHeader>
				<form onSubmit={onSubmit} className="flex flex-col gap-4">
					<div className="flex flex-col gap-2">
						<Label htmlFor="environment-name">Name</Label>
						<Input
							id="environment-name"
							autoFocus
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="staging"
						/>
					</div>
					<div className="flex flex-col gap-2">
						<Label htmlFor="environment-description">
							Description <span className="text-v2-faint">(optional)</span>
						</Label>
						<Input
							id="environment-description"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>
					<DialogFooter>
						<Button type="button" variant="ghost" onClick={() => close(false)}>
							Cancel
						</Button>
						<Button type="submit" isLoading={isPending} disabled={!name.trim()}>
							Create environment
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
};
