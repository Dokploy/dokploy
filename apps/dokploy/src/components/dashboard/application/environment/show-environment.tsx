import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { useEnvCompletionSource } from "~/components/shared/env-autocomplete";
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
import type { ServiceType } from "../advanced/show-resources";
import { EnvSaveBar } from "./show";

const addEnvironmentSchema = z.object({
	environment: z.string(),
	createEnvFile: z.boolean(),
});

type EnvironmentSchema = z.infer<typeof addEnvironmentSchema>;

interface Props {
	id: string;
	type: Exclude<ServiceType | "compose", "application">;
}

export const ShowEnvironment = ({ id, type }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canWrite = permissions?.envVars.write ?? false;
	const queryMap = {
		compose: () =>
			api.compose.one.useQuery({ composeId: id }, { enabled: !!id }),
		libsql: () => api.libsql.one.useQuery({ libsqlId: id }, { enabled: !!id }),
		mariadb: () =>
			api.mariadb.one.useQuery({ mariadbId: id }, { enabled: !!id }),
		mongo: () => api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id }),
		mysql: () => api.mysql.one.useQuery({ mysqlId: id }, { enabled: !!id }),
		postgres: () =>
			api.postgres.one.useQuery({ postgresId: id }, { enabled: !!id }),
		redis: () => api.redis.one.useQuery({ redisId: id }, { enabled: !!id }),
	};
	const { data, refetch } = queryMap[type]
		? queryMap[type]()
		: api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id });
	const utils = api.useUtils();
	const setCachedEnv = (env: string, createEnvFile: boolean) => {
		const setDataMap = {
			compose: () =>
				utils.compose.one.setData({ composeId: id }, (prev) =>
					prev ? { ...prev, env, createEnvFile } : prev,
				),
			libsql: () =>
				utils.libsql.one.setData({ libsqlId: id }, (prev) =>
					prev ? { ...prev, env } : prev,
				),
			mariadb: () =>
				utils.mariadb.one.setData({ mariadbId: id }, (prev) =>
					prev ? { ...prev, env } : prev,
				),
			mongo: () =>
				utils.mongo.one.setData({ mongoId: id }, (prev) =>
					prev ? { ...prev, env } : prev,
				),
			mysql: () =>
				utils.mysql.one.setData({ mysqlId: id }, (prev) =>
					prev ? { ...prev, env } : prev,
				),
			postgres: () =>
				utils.postgres.one.setData({ postgresId: id }, (prev) =>
					prev ? { ...prev, env } : prev,
				),
			redis: () =>
				utils.redis.one.setData({ redisId: id }, (prev) =>
					prev ? { ...prev, env } : prev,
				),
		};
		(setDataMap[type] ?? setDataMap.mongo)();
	};
	const [isEnvVisible, setIsEnvVisible] = useState(true);
	const completionSource = useEnvCompletionSource({
		projectEnv: data?.environment?.project?.env,
		environmentEnv: data?.environment?.env,
		projectId: data?.environment?.projectId,
		environmentId: data?.environment?.environmentId,
	});

	const mutationMap = {
		compose: () => api.compose.saveEnvironment.useMutation(),
		libsql: () => api.libsql.saveEnvironment.useMutation(),
		mariadb: () => api.mariadb.saveEnvironment.useMutation(),
		mongo: () => api.mongo.saveEnvironment.useMutation(),
		mysql: () => api.mysql.saveEnvironment.useMutation(),
		postgres: () => api.postgres.saveEnvironment.useMutation(),
		redis: () => api.redis.saveEnvironment.useMutation(),
	};
	const { mutateAsync, isPending } = mutationMap[type]
		? mutationMap[type]()
		: api.mongo.saveEnvironment.useMutation();

	const form = useForm<EnvironmentSchema>({
		defaultValues: {
			environment: "",
			createEnvFile: true,
		},
		resolver: zodResolver(addEnvironmentSchema),
	});

	// Watch form value
	const currentEnvironment = form.watch("environment");
	const currentCreateEnvFile = form.watch("createEnvFile");
	const composeData =
		type === "compose"
			? (data as { createEnvFile?: boolean; sourceType?: string } | undefined)
			: undefined;

	const { isDirty } = form.formState;
	const showCreateEnvFileToggle =
		type === "compose" &&
		(composeData?.sourceType !== "raw" || composeData?.createEnvFile === false);
	const hasChanges =
		currentEnvironment !== (data?.env || "") ||
		(showCreateEnvFileToggle &&
			currentCreateEnvFile !== (composeData?.createEnvFile ?? true));

	// Skip reset while editing so background refetches don't wipe edits
	useEffect(() => {
		if (data && !isDirty) {
			form.reset({
				environment: data.env || "",
				createEnvFile: composeData?.createEnvFile ?? true,
			});
		}
	}, [data, isDirty, form]);

	const onSubmit = async (formData: EnvironmentSchema) => {
		mutateAsync({
			composeId: id || "",
			libsqlId: id || "",
			mariadbId: id || "",
			mongoId: id || "",
			mysqlId: id || "",
			postgresId: id || "",
			redisId: id || "",
			env: formData.environment,
			...(type === "compose" && {
				createEnvFile: formData.createEnvFile,
			}),
		})
			.then(async () => {
				toast.success("Environments Added");
				// Otherwise the reset effect re-applies the pre-save cached value,
				// including when the refetch below fails
				setCachedEnv(formData.environment, formData.createEnvFile);
				// Keep edits typed while the save was in flight, as unsaved changes
				const current = form.getValues();
				form.reset(formData);
				if (current.environment !== formData.environment) {
					form.setValue("environment", current.environment, {
						shouldDirty: true,
					});
				}
				if (current.createEnvFile !== formData.createEnvFile) {
					form.setValue("createEnvFile", current.createEnvFile, {
						shouldDirty: true,
					});
				}
				await refetch();
			})
			.catch(() => {
				toast.error("Error adding environment");
			});
	};

	const handleCancel = () => {
		form.reset({
			environment: data?.env || "",
			createEnvFile: composeData?.createEnvFile ?? true,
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
				id="hook-form-environment"
				onSubmit={form.handleSubmit(onSubmit)}
				className="flex w-full flex-col gap-6"
			>
				<Secrets
					name="environment"
					title="Variables"
					description={
						type === "compose"
							? "Use them in your compose file as ${VAR}."
							: "Available to the container at runtime."
					}
					placeholder={["NODE_ENV=production", "PORT=3000"].join("\n")}
					completionSource={completionSource}
					projectId={data?.environment?.projectId}
					environmentId={data?.environment?.environmentId}
					editorClassName="h-[45vh] min-h-64"
					shared={{
						project: data?.environment?.project?.env,
						environment: data?.environment?.env,
					}}
					readOnly={!canWrite}
				/>

				{showCreateEnvFileToggle && (
					<div className="app-sheet">
						<FormField
							control={form.control}
							name="createEnvFile"
							render={({ field }) => (
								<FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 px-4 py-3">
									<div className="min-w-0">
										<FormLabel>Create .env file</FormLabel>
										<p className="text-xs text-muted-foreground">
											Writes these variables next to the compose file on every
											deploy. Turn off to keep the repository's own .env.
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
