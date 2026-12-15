import { ChevronDown, Plus, Save, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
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
					className="inline-flex h-8 items-center gap-2 border border-input bg-card px-2.5 text-[13px] hover:border-muted-foreground/40 hover:bg-accent rounded-md"
				>
					{current?.name}
					<ChevronDown className="size-3 text-muted-foreground" />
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
								<span className="font-sans text-[11px] text-muted-foreground/70">
									CURRENT
								</span>
							)}
						</DropdownMenuItem>
					))}
					{permissions?.environment.create && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								className="h-[34px] gap-2 text-muted-foreground"
								onSelect={() => setIsCreateOpen(true)}
							>
								<Plus className="size-3.5" />
								New environment
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			<EnvironmentDialog
				projectId={projectId}
				open={isCreateOpen}
				onOpenChange={setIsCreateOpen}
				onCreated={onSelect}
			/>
		</>
	);
};

export const EnvironmentDialog = ({
	projectId,
	environment,
	open,
	onOpenChange,
	onCreated,
}: {
	projectId: string;
	environment?: {
		environmentId: string;
		name: string;
		description?: string | null;
	};
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreated?: (environmentId: string) => void;
}) => {
	const utils = api.useUtils();
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const create = api.environment.create.useMutation();
	const update = api.environment.update.useMutation();
	const isPending = create.isPending || update.isPending;

	useEffect(() => {
		if (open) {
			setName(environment?.name ?? "");
			setDescription(environment?.description ?? "");
		}
	}, [open, environment]);

	const onSubmit = async (event: React.FormEvent) => {
		event.preventDefault();
		const values = {
			name: name.trim(),
			description: description.trim() || undefined,
		};
		await (environment
			? update.mutateAsync({
					environmentId: environment.environmentId,
					...values,
				})
			: create.mutateAsync({ projectId, ...values })
		)
			.then((result) => {
				toast.success(
					environment ? "Environment updated" : "Environment created",
				);
				utils.environment.byProjectId.invalidate({ projectId });
				utils.environment.one.invalidate();
				utils.project.all.invalidate();
				onOpenChange(false);
				if (!environment && result) onCreated?.(result.environmentId);
			})
			.catch((error) => toast.error(error.message));
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>
						{environment ? "Edit environment" : "New environment"}
					</DialogTitle>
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
							Description{" "}
							<span className="text-muted-foreground/70">(optional)</span>
						</Label>
						<Input
							id="environment-description"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="ghost"
							onClick={() => onOpenChange(false)}
						>
							<X />
							Cancel
						</Button>
						<Button type="submit" isLoading={isPending} disabled={!name.trim()}>
							{environment ? <Save /> : <Plus />}
							{environment ? "Save" : "Create environment"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
};
