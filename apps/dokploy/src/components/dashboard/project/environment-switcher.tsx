import { Check, ChevronsUpDown, Plus, Save, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandSeparator,
} from "~/components/ui/command";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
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
	const [open, setOpen] = useState(false);
	const [isCreateOpen, setIsCreateOpen] = useState(false);

	return (
		<>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger
					aria-label="Switch environment"
					className="flex h-[34px] min-w-0 items-center gap-2 rounded-md border border-transparent px-2 text-sm font-semibold hover:border-muted-foreground/30 hover:bg-accent aria-expanded:border-muted-foreground/30 aria-expanded:bg-accent"
				>
					<span className="max-w-40 truncate">{current?.name}</span>
					<ChevronsUpDown className="size-3.5 flex-none text-muted-foreground" />
				</PopoverTrigger>
				<PopoverContent align="start" className="w-72 p-0">
					<Command>
						<CommandInput placeholder="Find an environment…" />
						<CommandList>
							<CommandEmpty>No environments match.</CommandEmpty>
							<CommandGroup heading="Environments">
								{environments.map((environment) => (
									<CommandItem
										key={environment.environmentId}
										value={`${environment.name} ${environment.environmentId}`}
										onSelect={() => {
											setOpen(false);
											if (environment.environmentId !== currentId) {
												onSelect(environment.environmentId);
											}
										}}
										className="h-9 gap-2.5"
									>
										<span className="flex size-5 flex-none items-center justify-center rounded-[5px] bg-input text-[10px] font-semibold uppercase">
											{environment.name.slice(0, 2)}
										</span>
										<span className="flex-1 truncate">{environment.name}</span>
										{environment.environmentId === currentId && (
											<Check className="size-3.5" />
										)}
									</CommandItem>
								))}
							</CommandGroup>
							{permissions?.environment.create && (
								<>
									<CommandSeparator />
									<CommandGroup>
										<CommandItem
											value="__new-environment"
											onSelect={() => {
												setOpen(false);
												setIsCreateOpen(true);
											}}
											className="h-9 gap-2.5 text-muted-foreground"
										>
											<Plus className="size-3.5" />
											New environment
										</CommandItem>
									</CommandGroup>
								</>
							)}
						</CommandList>
					</Command>
				</PopoverContent>
			</Popover>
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
							variant="secondary"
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
