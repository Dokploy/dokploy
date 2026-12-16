import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import {
	SharedEnvLayers,
	useEnvView,
} from "~/components/dashboard/shared-env/shared-env-layers";
import { CodeEditor } from "~/components/shared/code-editor";
import { useEnvCompletionSource } from "~/components/shared/env-autocomplete";
import { VaultImportDialog } from "~/components/shared/vault-import-dialog";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import {
	Form,
	FormControl,
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Switch } from "~/components/ui/switch";
import { Toggle } from "~/components/ui/toggle";
import { api } from "~/utils/api";
import type { ServiceType } from "../advanced/show-resources";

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
	const utils = api.useUtils();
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
	const [isEnvVisible, setIsEnvVisible] = useState(true);
	const [envView, setEnvView] = useEnvView(id, "compose", type === "compose");
	const isTable = type === "compose" && envView === "table";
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

	const showCreateEnvFileToggle =
		type === "compose" &&
		(composeData?.sourceType !== "raw" || composeData?.createEnvFile === false);
	const hasChanges =
		currentEnvironment !== (data?.env || "") ||
		(showCreateEnvFileToggle &&
			currentCreateEnvFile !== (composeData?.createEnvFile ?? true));

	useEffect(() => {
		if (data) {
			form.reset({
				environment: data.env || "",
				createEnvFile: composeData?.createEnvFile ?? true,
			});
		}
	}, [data, form]);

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
				await refetch();
				if (type === "compose") {
					await utils.sharedEnv.forService.invalidate({
						serviceId: id,
						serviceType: "compose",
					});
				}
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
		<div className="flex w-full flex-col gap-5 ">
			<Card className="bg-background">
				<CardHeader className="flex flex-row w-full items-center justify-between">
					<div>
						<CardTitle className="text-xl">Environment Settings</CardTitle>
						<CardDescription>
							You can add environment variables to your resource.
							{hasChanges && (
								<span className="text-yellow-500 ml-2">
									(You have unsaved changes)
								</span>
							)}
						</CardDescription>
					</div>

					<Toggle
						aria-label="Toggle bold"
						className={isTable ? "hidden" : undefined}
						pressed={isEnvVisible}
						onPressedChange={setIsEnvVisible}
					>
						{isEnvVisible ? (
							<EyeOffIcon className="h-4 w-4 text-muted-foreground" />
						) : (
							<EyeIcon className="h-4 w-4 text-muted-foreground" />
						)}
					</Toggle>
				</CardHeader>
				<CardContent>
					<Form {...form}>
						<form
							id="hook-form"
							onSubmit={form.handleSubmit(onSubmit)}
							className="w-full space-y-4"
						>
							{type === "compose" && (
								<SharedEnvLayers
									serviceId={id}
									serviceType="compose"
									view={envView}
									onViewChange={setEnvView}
								/>
							)}
							<FormField
								control={form.control}
								name="environment"
								render={({ field }) => (
									<FormItem className={isTable ? "hidden" : undefined}>
										<div className="flex justify-end">
											<VaultImportDialog
												projectId={data?.environment?.projectId}
												environmentId={data?.environment?.environmentId}
												currentEnv={field.value ?? ""}
												onImport={(next) =>
													form.setValue("environment", next, {
														shouldDirty: true,
													})
												}
											/>
										</div>
										<FormControl className="">
											<CodeEditor
												style={
													{
														WebkitTextSecurity: isEnvVisible ? "disc" : null,
													} as CSSProperties
												}
												language="properties"
												completionSource={completionSource}
												disabled={isEnvVisible}
												className="font-mono"
												wrapperClassName="compose-file-editor"
												placeholder={`NODE_ENV=production
PORT=3000
														`}
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>

							{showCreateEnvFileToggle && (
								<FormField
									control={form.control}
									name="createEnvFile"
									render={({ field }) => (
										<FormItem className="flex flex-row items-center justify-between p-3 border rounded-lg shadow-xs">
											<div className="space-y-0.5">
												<FormLabel>Create Environment File</FormLabel>
												<FormDescription>
													When enabled, an .env file will be created in the same
													directory as your compose file on every deploy.
													Disable this to keep a repository-provided .env; the
													variables above will then be ignored. Takes effect on
													the next deploy.
												</FormDescription>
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
							)}

							{canWrite && (
								<div className="flex flex-row justify-end gap-2">
									{hasChanges && (
										<Button
											type="button"
											variant="outline"
											onClick={handleCancel}
										>
											Cancel
										</Button>
									)}
									<Button
										isLoading={isPending}
										className="w-fit"
										type="submit"
										disabled={!hasChanges}
									>
										Save
									</Button>
								</div>
							)}
						</form>
					</Form>
				</CardContent>
			</Card>
		</div>
	);
};
