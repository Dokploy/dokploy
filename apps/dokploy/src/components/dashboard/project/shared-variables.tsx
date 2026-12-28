import { useBlocker } from "@tanstack/react-router";
import { Variable } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { EnvSaveBar } from "~/components/dashboard/application/environment/show";
import { BillingLink } from "~/components/shared/alert-block";
import { useEnvCompletionSource } from "~/components/shared/env-autocomplete";
import { SectionCard } from "~/components/shared/section-card";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Form } from "~/components/ui/form";
import { Secrets } from "~/components/ui/secrets";
import { api } from "~/utils/api";

interface Props {
	projectId: string;
	environmentId: string;
	/** False while another project view is open and this one only holds unsaved edits. */
	visible: boolean;
	onUnsavedChange: (hasChanges: boolean) => void;
}

const SCOPES = ["project", "environment"] as const;

export const SharedVariables = ({
	projectId,
	environmentId,
	visible,
	onUnsavedChange,
}: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: project } = api.project.one.useQuery({ projectId });
	const { data: environment } = api.environment.one.useQuery({ environmentId });
	const updateProject = api.project.update.useMutation();
	const updateEnvironment = api.environment.update.useMutation();
	const isPending = updateProject.isPending || updateEnvironment.isPending;
	const error = updateProject.error ?? updateEnvironment.error;

	const savedProject = project?.env ?? "";
	const savedEnvironment = environment?.env ?? "";
	const form = useForm({
		defaultValues: { project: savedProject, environment: savedEnvironment },
	});
	const { dirtyFields } = form.formState;
	const hasChanges = !!dirtyFields.project || !!dirtyFields.environment;

	// The page polls the environment, so new data must not replace a group that is being edited.
	useEffect(() => {
		if (!form.getFieldState("project").isDirty) {
			form.resetField("project", { defaultValue: savedProject });
		}
	}, [savedProject, form]);
	useEffect(() => {
		if (!form.getFieldState("environment").isDirty) {
			form.resetField("environment", { defaultValue: savedEnvironment });
		}
	}, [savedEnvironment, form]);

	useEffect(() => {
		onUnsavedChange(hasChanges);
		return () => onUnsavedChange(false);
	}, [hasChanges, onUnsavedChange]);

	const projectCompletion = useEnvCompletionSource({
		includeShared: false,
		projectId,
	});
	const environmentCompletion = useEnvCompletionSource({
		includeShared: false,
		projectId,
		environmentId,
	});

	const blocker = useBlocker({
		shouldBlockFn: ({ current, next }) => {
			const environmentOf = (location: typeof current) =>
				(location.search as { environmentId?: string }).environmentId;
			return (
				current.pathname !== next.pathname ||
				environmentOf(current) !== environmentOf(next)
			);
		},
		enableBeforeUnload: hasChanges,
		disabled: !hasChanges,
		withResolver: true,
	});

	const save = {
		project: (env: string) => updateProject.mutateAsync({ projectId, env }),
		environment: (env: string) =>
			updateEnvironment.mutateAsync({ environmentId, env }),
	};

	const onSubmit = async () => {
		if (isPending) return;
		updateProject.reset();
		updateEnvironment.reset();
		try {
			for (const scope of SCOPES) {
				if (!form.getFieldState(scope).isDirty) continue;
				const submitted = form.getValues(scope);
				await save[scope](submitted);
				const current = form.getValues(scope);
				form.resetField(scope, { defaultValue: submitted });
				// Keeps anything typed while the request was running.
				if (current !== submitted) {
					form.setValue(scope, current, { shouldDirty: true });
				}
			}
			toast.success("Shared variables saved", {
				description: "Services use them after their next deploy.",
			});
		} catch {
			toast.error("Error saving shared variables");
		}
		await Promise.all([
			utils.project.all.invalidate(),
			utils.project.one.invalidate({ projectId }),
			utils.environment.one.invalidate({ environmentId }),
		]);
	};

	useEffect(() => {
		if (!visible || !hasChanges) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyS") return;
			e.preventDefault();
			onSubmit();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	});

	const canWriteProject = !!permissions?.projectEnvVars.write;
	const canWriteEnvironment = !!permissions?.environmentEnvVars.write;

	return (
		<Form {...form}>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					onSubmit();
				}}
				className="mx-auto flex w-full max-w-[1200px] flex-col px-4 pt-8 pb-[72px] sm:px-10 sm:pt-10"
			>
				<SectionCard
					icon={Variable}
					title="Shared variables"
					description="Set a value once and use it in several services. A service only gets the ones it refers to in its own Environment tab."
				>
					<div className="flex flex-col gap-8 p-4 sm:p-6">
						{permissions?.projectEnvVars.read && project && (
							<Secrets
								name="project"
								title="Project variables"
								description={
									<>
										For every environment of {project.name}. Refer to one with{" "}
										<Syntax>{"${{project.NAME}}"}</Syntax>
									</>
								}
								placeholder={["NODE_ENV=production", "PORT=3000"].join("\n")}
								completionSource={projectCompletion}
								projectId={projectId}
								readOnly={!canWriteProject}
							/>
						)}
						{permissions?.environmentEnvVars.read && environment && (
							<Secrets
								name="environment"
								title="Environment variables"
								description={
									<>
										Only for {environment.name}. Refer to one with{" "}
										<Syntax>{"${{environment.NAME}}"}</Syntax>
									</>
								}
								placeholder={[
									"API_URL=https://example.com",
									"LOG_LEVEL=info",
								].join("\n")}
								completionSource={environmentCompletion}
								projectId={projectId}
								environmentId={environmentId}
								readOnly={!canWriteEnvironment}
							/>
						)}
						{error && (
							<div role="alert" className="app-error">
								{error.message}
								<BillingLink message={error.message} />
							</div>
						)}
						{(canWriteProject || canWriteEnvironment) && (
							<EnvSaveBar
								hasChanges={hasChanges}
								isPending={isPending}
								onCancel={() =>
									form.reset({
										project: savedProject,
										environment: savedEnvironment,
									})
								}
							/>
						)}
					</div>
				</SectionCard>
			</form>
			<AlertDialog
				open={blocker.status === "blocked"}
				onOpenChange={(open) => {
					if (!open) blocker.reset?.();
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Leave without saving?</AlertDialogTitle>
						<AlertDialogDescription>
							Your changes to the shared variables will be lost.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Keep editing</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => blocker.proceed?.()}
						>
							Discard and leave
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Form>
	);
};

const Syntax = ({ children }: { children: ReactNode }) => (
	<code className="font-mono">{children}</code>
);
