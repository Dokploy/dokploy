import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Undo2 } from "lucide-react";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { useEnvCompletionSource } from "~/components/shared/env-autocomplete";
import { Button } from "~/components/ui/button";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
} from "~/components/ui/form";
import { Secrets } from "~/components/ui/secrets";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

const addEnvironmentSchema = z.object({
	env: z.string(),
	buildArgs: z.string(),
	buildSecrets: z.string(),
	createEnvFile: z.boolean(),
});

type EnvironmentSchema = z.infer<typeof addEnvironmentSchema>;

interface Props {
	applicationId: string;
}

export const ShowEnvironment = ({ applicationId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canWrite = permissions?.envVars.write ?? false;
	const utils = api.useUtils();
	const { mutateAsync, isPending } =
		api.application.saveEnvironment.useMutation();

	const { data, refetch } = api.application.one.useQuery(
		{
			applicationId,
		},
		{
			enabled: !!applicationId,
		},
	);

	const completionSource = useEnvCompletionSource({
		projectEnv: data?.environment?.project?.env,
		environmentEnv: data?.environment?.env,
		projectId: data?.environment?.projectId,
		environmentId: data?.environment?.environmentId,
	});

	const form = useForm<EnvironmentSchema>({
		defaultValues: {
			env: "",
			buildArgs: "",
			buildSecrets: "",
			createEnvFile: true,
		},
		resolver: zodResolver(addEnvironmentSchema),
	});

	// Watch form values
	const currentEnv = form.watch("env");
	const currentBuildArgs = form.watch("buildArgs");
	const currentBuildSecrets = form.watch("buildSecrets");
	const currentCreateEnvFile = form.watch("createEnvFile");
	const { isDirty } = form.formState;
	const hasChanges =
		currentEnv !== (data?.env || "") ||
		currentBuildArgs !== (data?.buildArgs || "") ||
		currentBuildSecrets !== (data?.buildSecrets || "") ||
		currentCreateEnvFile !== (data?.createEnvFile ?? true);

	// Skip reset while editing so background refetches don't wipe edits
	useEffect(() => {
		if (data && !isDirty) {
			form.reset({
				env: data.env || "",
				buildArgs: data.buildArgs || "",
				buildSecrets: data.buildSecrets || "",
				createEnvFile: data.createEnvFile ?? true,
			});
		}
	}, [data, isDirty, form]);

	const onSubmit = async (formData: EnvironmentSchema) => {
		// Only send fields edited in this tab, so a stale form cannot
		// revert values saved from another tab or user (see #6392).
		const dirtyFields = form.formState.dirtyFields;
		const changedFields = Object.fromEntries(
			Object.entries(dirtyFields)
				.filter(([, isDirty]) => isDirty)
				.map(([key]) => [key, formData[key as keyof EnvironmentSchema]]),
		);
		mutateAsync({
			...changedFields,
			applicationId,
		})
			.then(async () => {
				toast.success("Variables saved");
				// Otherwise the reset effect re-applies the pre-save cached value
				utils.application.one.setData({ applicationId }, (prev) =>
					prev ? { ...prev, ...changedFields } : prev,
				);
				form.reset({ ...formData, ...changedFields });
				await refetch();
			})
			.catch(() => {
				toast.error("Error saving variables");
			});
	};

	const handleCancel = () => {
		form.reset({
			env: data?.env || "",
			buildArgs: data?.buildArgs || "",
			buildSecrets: data?.buildSecrets || "",
			createEnvFile: data?.createEnvFile ?? true,
		});
	};

	// Add keyboard shortcut for Ctrl+S/Cmd+S
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.code === "KeyS" && !isPending) {
				e.preventDefault();
				form.handleSubmit(onSubmit)();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [form, onSubmit, isPending]);

	return (
		<Form {...form}>
			<form
				onSubmit={form.handleSubmit(onSubmit)}
				className="flex w-full flex-col gap-6"
			>
				<Secrets
					name="env"
					title="Variables"
					description="Available to the container at runtime."
					placeholder={["NODE_ENV=production", "PORT=3000"].join("\n")}
					completionSource={completionSource}
					projectId={data?.environment?.projectId}
					environmentId={data?.environment?.environmentId}
					editorClassName="h-[45vh] min-h-64"
					readOnly={!canWrite}
				/>
				{data?.buildType === "dockerfile" && (
					<>
						<Secrets
							name="buildArgs"
							title="Build arguments"
							description="Passed as --build-arg, only during the build."
							placeholder="NPM_TOKEN=xyz"
							completionSource={completionSource}
							editorClassName="h-40"
							readOnly={!canWrite}
						/>
						<Secrets
							name="buildSecrets"
							title="Build secrets"
							description="Mounted as Docker build secrets, never stored in the image."
							placeholder="NPM_TOKEN=xyz"
							completionSource={completionSource}
							editorClassName="h-40"
							readOnly={!canWrite}
						/>
						<div className="rounded-lg border border-border">
							<FormField
								control={form.control}
								name="createEnvFile"
								render={({ field }) => (
									<FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 px-4 py-3">
										<div className="min-w-0">
											<FormLabel>Create .env file</FormLabel>
											<p className="text-xs text-muted-foreground">
												Writes the variables next to the Dockerfile during the
												build.
											</p>
										</div>
										<FormControl>
											<Switch
												checked={field.value}
												onCheckedChange={field.onChange}
												disabled={!canWrite}
											/>
										</FormControl>
									</FormItem>
								)}
							/>
						</div>
					</>
				)}
				{canWrite && (
					<EnvSaveBar
						hasChanges={hasChanges}
						isPending={isPending}
						onCancel={handleCancel}
					/>
				)}
			</form>
		</Form>
	);
};

export const EnvSaveBar = ({
	hasChanges,
	isPending,
	onCancel,
}: {
	hasChanges: boolean;
	isPending: boolean;
	onCancel: () => void;
}) => (
	<div className="sticky -bottom-6 z-10 -mx-1 -mb-6 flex items-center justify-end gap-2 border-t border-border bg-background px-1 pt-3 pb-6">
		{hasChanges && (
			<>
				<span className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
					<span className="size-1.5 rounded-full bg-yellow-600 dark:bg-yellow-500" />
					Unsaved changes
				</span>
				<Button type="button" variant="ghost" size="sm" onClick={onCancel}>
					<Undo2 />
					Discard
				</Button>
			</>
		)}
		<Button
			isLoading={isPending}
			size="sm"
			type="submit"
			disabled={!hasChanges}
		>
			Save
		</Button>
	</div>
);
