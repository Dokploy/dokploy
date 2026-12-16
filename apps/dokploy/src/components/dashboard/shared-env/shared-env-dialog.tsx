import { sharedEnvName } from "@dokploy/server/db/validations/shared-env";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CodeEditor } from "~/components/shared/code-editor";
import { DialogAction } from "~/components/shared/dialog-action";
import { useEnvCompletionSource } from "~/components/shared/env-autocomplete";
import { VaultImportDialog } from "~/components/shared/vault-import-dialog";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { RedeployPicker, type SharedEnvUsage } from "./redeploy-picker";

const NEW_GROUP = "new";

const groupSchema = z.object({
	name: sharedEnvName,
	env: z.string(),
});

type GroupValues = z.infer<typeof groupSchema>;
type Group = RouterOutputs["sharedEnv"]["byEnvironment"][number];

interface Props {
	environmentId: string;
	groupId?: string;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	children?: ReactNode;
}

export const SharedEnvDialog = ({
	environmentId,
	groupId,
	open,
	onOpenChange,
	children,
}: Props) => {
	const [innerOpen, setInnerOpen] = useState(false);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canRead = permissions?.environmentEnvVars.read ?? false;
	const canWrite = permissions?.environmentEnvVars.write ?? false;

	if (!canRead) {
		return null;
	}

	return (
		<Dialog
			open={open ?? innerOpen}
			onOpenChange={onOpenChange ?? setInnerOpen}
		>
			{children && <DialogTrigger asChild>{children}</DialogTrigger>}
			<DialogContent className="sm:max-w-5xl" aria-describedby={undefined}>
				<DialogHeader>
					<DialogTitle>Shared env</DialogTitle>
				</DialogHeader>
				<GroupManager
					environmentId={environmentId}
					groupId={groupId}
					canWrite={canWrite}
				/>
			</DialogContent>
		</Dialog>
	);
};

interface ManagerProps {
	environmentId: string;
	groupId?: string;
	canWrite: boolean;
}

const GroupManager = ({ environmentId, groupId, canWrite }: ManagerProps) => {
	const { data: groups, isLoading } = api.sharedEnv.byEnvironment.useQuery({
		environmentId,
	});
	const [selected, setSelected] = useState<string | null>(groupId ?? null);
	const [redeploy, setRedeploy] = useState<SharedEnvUsage[] | null>(null);

	useEffect(() => {
		if (!groups) return;
		const exists =
			selected === NEW_GROUP ||
			groups.some((group) => group.sharedEnvId === selected);
		if (!exists) {
			setSelected(groups[0]?.sharedEnvId ?? NEW_GROUP);
		}
	}, [groups, selected]);

	const current = groups?.find((group) => group.sharedEnvId === selected);
	const askRedeploy = (services: SharedEnvUsage[]) => {
		if (services.length > 0) setRedeploy(services);
	};

	return (
		<div className="grid min-h-[480px] gap-4 md:grid-cols-[200px_1fr]">
			<nav className="flex flex-col gap-1 md:border-r md:pr-4">
				{groups?.map((group) => (
					<button
						key={group.sharedEnvId}
						type="button"
						onClick={() => {
							setRedeploy(null);
							setSelected(group.sharedEnvId);
						}}
						className={cn(
							"truncate rounded-md px-3 py-2 text-left font-mono text-sm text-muted-foreground hover:bg-muted hover:text-foreground",
							selected === group.sharedEnvId && "bg-muted text-foreground",
						)}
					>
						{group.name}
					</button>
				))}
				{canWrite && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="mt-2"
						onClick={() => {
							setRedeploy(null);
							setSelected(NEW_GROUP);
						}}
					>
						<Plus className="size-4" />
						New group
					</Button>
				)}
			</nav>
			<section className="min-w-0">
				{redeploy ? (
					<RedeployPicker
						services={redeploy}
						onDone={() => setRedeploy(null)}
					/>
				) : isLoading || !selected ? null : selected === NEW_GROUP &&
					!canWrite ? (
					<p className="text-sm text-muted-foreground">No groups yet</p>
				) : (
					<GroupForm
						key={selected}
						environmentId={environmentId}
						group={current}
						canWrite={canWrite}
						onSaved={(sharedEnvId) => {
							setSelected(sharedEnvId);
							askRedeploy(current?.usedBy ?? []);
						}}
						onRemoved={() => {
							setSelected(null);
							askRedeploy(current?.usedBy ?? []);
						}}
					/>
				)}
			</section>
		</div>
	);
};

interface FormProps {
	environmentId: string;
	group?: Group;
	canWrite: boolean;
	onSaved: (sharedEnvId: string) => void;
	onRemoved: () => void;
}

const GroupForm = ({
	environmentId,
	group,
	canWrite,
	onSaved,
	onRemoved,
}: FormProps) => {
	const utils = api.useUtils();
	const create = api.sharedEnv.create.useMutation();
	const update = api.sharedEnv.update.useMutation();
	const remove = api.sharedEnv.remove.useMutation();
	const { data: environment } = api.environment.one.useQuery({ environmentId });
	const completionSource = useEnvCompletionSource({
		projectEnv: environment?.project?.env,
		environmentEnv: environment?.env,
		projectId: environment?.projectId,
		environmentId,
	});

	const form = useForm<GroupValues>({
		defaultValues: { name: group?.name ?? "", env: group?.env ?? "" },
		resolver: zodResolver(groupSchema),
	});

	const onSubmit = async (values: GroupValues) => {
		try {
			const saved = group
				? await update.mutateAsync({
						sharedEnvId: group.sharedEnvId,
						...values,
					})
				: await create.mutateAsync({ environmentId, ...values });
			await utils.sharedEnv.invalidate();
			toast.success("Group saved");
			onSaved(saved.sharedEnvId);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error saving group",
			);
		}
	};

	const onRemove = async () => {
		if (!group) return;
		try {
			await remove.mutateAsync({ sharedEnvId: group.sharedEnvId });
			await utils.sharedEnv.invalidate();
			toast.success("Group deleted");
			onRemoved();
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error deleting group",
			);
		}
	};

	return (
		<Form {...form}>
			<form
				// Portal: stop submit reaching parent forms.
				onSubmit={(event) => {
					event.stopPropagation();
					form.handleSubmit(onSubmit)(event);
				}}
				className="flex flex-col gap-4"
			>
				<FormField
					control={form.control}
					name="name"
					render={({ field }) => (
						<FormItem>
							<FormLabel>Name</FormLabel>
							<FormControl>
								<Input
									className="font-mono"
									placeholder="backend"
									readOnly={!canWrite}
									{...field}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				<FormField
					control={form.control}
					name="env"
					render={({ field }) => (
						<FormItem>
							<div className="flex items-center justify-between">
								<FormLabel>Variables</FormLabel>
								{canWrite && (
									<VaultImportDialog
										projectId={environment?.projectId}
										environmentId={environmentId}
										currentEnv={field.value ?? ""}
										onImport={(next) =>
											form.setValue("env", next, { shouldDirty: true })
										}
									/>
								)}
							</div>
							<FormControl>
								<CodeEditor
									language="properties"
									completionSource={completionSource}
									lineWrapping
									readOnly={!canWrite}
									wrapperClassName="h-80 font-mono"
									placeholder={"DATABASE_URL=\nREDIS_URL="}
									{...field}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				{group && group.usedBy.length > 0 && (
					<div className="flex flex-col gap-2">
						<span className="text-sm text-muted-foreground">Used by</span>
						<div className="flex flex-wrap gap-2">
							{group.usedBy.map((service) => (
								<span
									key={service.serviceId}
									className="rounded-full border px-3 py-1 text-xs"
								>
									{service.name}
								</span>
							))}
						</div>
					</div>
				)}
				{canWrite && (
					<div className="flex items-center justify-between gap-2">
						{group ? (
							<DialogAction
								title="Delete group?"
								description="Linked services lose these variables on next deploy."
								onClick={onRemove}
							>
								<Button
									type="button"
									variant="ghost"
									className="text-destructive"
									isLoading={remove.isPending}
								>
									<Trash2 className="size-4" />
									Delete
								</Button>
							</DialogAction>
						) : (
							<span />
						)}
						<Button
							type="submit"
							isLoading={create.isPending || update.isPending}
						>
							Save
						</Button>
					</div>
				)}
			</form>
		</Form>
	);
};
