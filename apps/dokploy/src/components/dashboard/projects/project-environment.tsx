import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Variable } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { BillingLink } from "~/components/shared/alert-block";
import { CodeEditor } from "~/components/shared/code-editor";
import { useEnvCompletionSource } from "~/components/shared/env-autocomplete";
import { VaultImportDialog } from "~/components/shared/vault-import-dialog";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormMessage,
} from "~/components/ui/form";
import { api } from "~/utils/api";

const updateProjectSchema = z.object({
	env: z.string().optional(),
});

type UpdateProject = z.infer<typeof updateProjectSchema>;

interface Props {
	projectId: string;
	children?: React.ReactNode;
}

export const ProjectEnvironment = ({ projectId, children }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canRead = permissions?.projectEnvVars.read ?? false;
	const canWrite = permissions?.projectEnvVars.write ?? false;
	const [isOpen, setIsOpen] = useState(false);
	const utils = api.useUtils();
	const { mutateAsync, error, isError, isPending } =
		api.project.update.useMutation();
	const { data } = api.project.one.useQuery(
		{
			projectId,
		},
		{
			enabled: !!projectId,
		},
	);

	const completionSource = useEnvCompletionSource({
		includeShared: false,
		projectId,
	});
	const form = useForm<UpdateProject>({
		defaultValues: {
			env: data?.env ?? "",
		},
		resolver: zodResolver(updateProjectSchema),
	});
	// Read formState during render so React Hook Form subscribes to
	// isDirty; reading it only in event callbacks can miss early edits.
	const { isDirty } = form.formState;

	useEffect(() => {
		if (!isOpen) form.reset({ env: data?.env ?? "" });
	}, [isOpen, data?.env, form]);

	const onSubmit = async (formData: UpdateProject) => {
		await mutateAsync({
			env: formData.env || "",
			projectId: projectId,
		})
			.then(() => {
				toast.success("Project variables updated");
				setIsOpen(false);
				utils.project.all.invalidate();
				utils.project.one.invalidate({ projectId });
			})
			.catch(() => {
				toast.error("Error updating the env");
			})
			.finally(() => {});
	};

	// Add keyboard shortcut for Ctrl+S/Cmd+S
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (
				(e.ctrlKey || e.metaKey) &&
				e.code === "KeyS" &&
				!isPending &&
				isOpen
			) {
				e.preventDefault();
				form.handleSubmit(onSubmit)();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [form, onSubmit, isPending, isOpen]);

	if (!canRead) {
		return null;
	}

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				{children ?? (
					<DropdownMenuItem
						className="w-full cursor-pointer"
						onSelect={(e) => e.preventDefault()}
					>
						<Variable />
						<span>Project variables</span>
					</DropdownMenuItem>
				)}
			</DialogTrigger>
			<DialogContent
				className="sm:max-w-6xl"
				onEscapeKeyDown={(e) => {
					if (isDirty && !confirm("Discard unsaved changes?")) {
						e.preventDefault();
					}
				}}
				onInteractOutside={(e) => {
					if (isDirty && !confirm("Discard unsaved changes?")) {
						e.preventDefault();
					}
				}}
			>
				<DialogHeader>
					<DialogTitle>Project variables</DialogTitle>
				</DialogHeader>
				{isError && (
					<div className="app-error">
						{error?.message}
						<BillingLink message={error?.message} />
					</div>
				)}
				<div className="grid gap-4">
					<div className="grid items-center gap-4">
						<Form {...form}>
							<form
								onSubmit={form.handleSubmit(onSubmit)}
								className="grid w-full gap-4 "
							>
								<FormField
									control={form.control}
									name="env"
									render={({ field }) => (
										<FormItem>
											<div className="flex items-center justify-between">
												<p className="text-xs text-muted-foreground">
													Shared by every service of this project. Reference
													with{" "}
													<code className="font-mono">
														${"{{project.NAME}}"}
													</code>
													.
												</p>
												<VaultImportDialog
													projectId={projectId}
													currentEnv={field.value ?? ""}
													onImport={(next) =>
														form.setValue("env", next, { shouldDirty: true })
													}
												/>
											</div>
											<FormControl>
												<CodeEditor
													completionSource={completionSource}
													lineWrapping
													language="properties"
													readOnly={!canWrite}
													minHeight="18rem"
													maxHeight="min(60vh, 35rem)"
													wrapperClassName="font-mono"
													placeholder={`NODE_ENV=production
PORT=3000`}
													{...field}
												/>
											</FormControl>

											<pre>
												<FormMessage />
											</pre>
										</FormItem>
									)}
								/>
								{canWrite && (
									<DialogFooter>
										<Button
											type="button"
											variant="secondary"
											onClick={() => setIsOpen(false)}
										>
											Cancel
										</Button>
										<Button isLoading={isPending} type="submit">
											Save
										</Button>
									</DialogFooter>
								)}
							</form>
						</Form>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
