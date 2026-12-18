import {
	ADDITIONAL_FLAG_ERROR,
	ADDITIONAL_FLAG_REGEX,
	DISALLOWED_ADDITIONAL_FLAG_ERROR,
	isDisallowedAdditionalFlag,
} from "@dokploy/server/db/validations/destination";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import {
	ChevronRight,
	FlaskConical,
	KeyRound,
	Pencil,
	Plus,
	Save,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { SwitchRow } from "~/components/dashboard/application/schedules/schedule-fields";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { S3_PROVIDERS } from "./constants";

const createAddDestinationSchema = (keysRequired: boolean) =>
	z
		.object({
			name: z.string().min(1, "Name is required"),
			provider: z.string().min(1, "Provider is required"),
			accessKeyId: z.string(),
			secretAccessKey: z.string(),
			bucket: z.string().min(1, "Bucket is required"),
			region: z.string(),
			endpoint: z.string(),
			serverId: z.string().optional(),
			additionalFlags: z
				.array(
					z.object({
						value: z
							.string()
							.min(1, "Flag cannot be empty")
							.regex(ADDITIONAL_FLAG_REGEX, ADDITIONAL_FLAG_ERROR)
							.refine(
								(flag) => !isDisallowedAdditionalFlag(flag),
								DISALLOWED_ADDITIONAL_FLAG_ERROR,
							),
					}),
				)
				.optional(),
			encryptionEnabled: z.boolean(),
			encryptionKey: z.string(),
		})
		.superRefine((data, ctx) => {
			const hasAccessKey = data.accessKeyId.trim().length > 0;
			const hasSecretAccessKey = data.secretAccessKey.trim().length > 0;

			if (keysRequired) {
				if (!hasAccessKey) {
					ctx.addIssue({
						code: "custom",
						message: "Access Key Id is required",
						path: ["accessKeyId"],
					});
				}
				if (!hasSecretAccessKey) {
					ctx.addIssue({
						code: "custom",
						message: "Secret Access Key is required",
						path: ["secretAccessKey"],
					});
				}
			} else {
				if (hasAccessKey && !hasSecretAccessKey) {
					ctx.addIssue({
						code: "custom",
						message:
							"Secret Access Key is required when Access Key Id is provided",
						path: ["secretAccessKey"],
					});
				}

				if (!hasAccessKey && hasSecretAccessKey) {
					ctx.addIssue({
						code: "custom",
						message:
							"Access Key Id is required when Secret Access Key is provided",
						path: ["accessKeyId"],
					});
				}
			}

			if (data.provider !== "AWS" && !data.endpoint.trim()) {
				ctx.addIssue({
					code: "custom",
					message: "Endpoint is required",
					path: ["endpoint"],
				});
			}
		});

type AddDestination = z.infer<ReturnType<typeof createAddDestinationSchema>>;

interface Props {
	destinationId?: string;
}

export const HandleDestinations = ({ destinationId }: Props) => {
	const [open, setOpen] = useState(false);
	const utils = api.useUtils();
	const { data: servers } = api.server.withSSHKey.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: user } = api.user.get.useQuery();
	const { data: webServerSettings } =
		api.settings.getWebServerSettings.useQuery();
	const canUseKeyless = !isCloud && user?.role === "owner";
	const hostEnvAuthEnabled =
		canUseKeyless &&
		!!webServerSettings?.s3EnvAuthOrganizationId &&
		webServerSettings.s3EnvAuthOrganizationId === user?.organizationId;

	const { mutateAsync, error, isPending } = destinationId
		? api.destination.update.useMutation()
		: api.destination.create.useMutation();

	const { data: destination } = api.destination.one.useQuery(
		{
			destinationId: destinationId || "",
		},
		{
			enabled: !!destinationId,
			refetchOnWindowFocus: false,
		},
	);
	const {
		mutateAsync: testConnection,
		isPending: isPendingConnection,
		error: connectionError,
	} = api.destination.testConnection.useMutation();

	const destinationSchema = useMemo(
		() => createAddDestinationSchema(!canUseKeyless),
		[canUseKeyless],
	);

	const form = useForm<AddDestination>({
		defaultValues: {
			provider: "",
			accessKeyId: "",
			bucket: "",
			name: "",
			region: "",
			secretAccessKey: "",
			endpoint: "",
			additionalFlags: [],
			encryptionEnabled: false,
			encryptionKey: "",
		},
		resolver: zodResolver(destinationSchema),
	});

	const hasStoredKey = typeof destination?.encryptionKey === "string";
	const encryptionEnabled = form.watch("encryptionEnabled");
	const selectedProvider = form.watch("provider");
	const accessKeyId = form.watch("accessKeyId");
	const secretAccessKey = form.watch("secretAccessKey");
	const isKeyless =
		canUseKeyless && !accessKeyId.trim() && !secretAccessKey.trim();
	const showServerSelector = Boolean(isCloud || isKeyless);

	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "additionalFlags",
	});

	useEffect(() => {
		if (destination) {
			form.reset({
				name: destination.name,
				provider: destination.provider || "",
				accessKeyId: destination.accessKey,
				secretAccessKey: destination.secretAccessKey,
				bucket: destination.bucket,
				region: destination.region,
				endpoint: destination.endpoint,
				additionalFlags:
					destination.additionalFlags?.map((f) => ({ value: f })) ?? [],
				encryptionEnabled: destination.encryptionEnabled,
				encryptionKey: destination.encryptionKey ?? "",
			});
		} else {
			form.reset();
		}
	}, [form, form.reset, form.formState.isSubmitSuccessful, destination]);

	const onSubmit = async (data: AddDestination) => {
		if (
			!hasStoredKey &&
			data.encryptionEnabled &&
			data.encryptionKey.length < 16
		) {
			form.setError("encryptionKey", {
				message: "The encryption key must be at least 16 characters",
			});
			return;
		}
		const hasKeys =
			data.accessKeyId.trim().length > 0 &&
			data.secretAccessKey.trim().length > 0;
		await mutateAsync({
			provider: data.provider || "",
			accessKey: hasKeys ? data.accessKeyId : "",
			bucket: data.bucket,
			endpoint: data.endpoint.trim(),
			name: data.name,
			region: data.region,
			secretAccessKey: hasKeys ? data.secretAccessKey : "",
			destinationId: destinationId || "",
			additionalFlags: data.additionalFlags?.map((f) => f.value) ?? [],
			encryptionEnabled: data.encryptionEnabled,
			encryptionKey:
				hasStoredKey || !data.encryptionEnabled
					? undefined
					: data.encryptionKey,
		})
			.then(async () => {
				toast.success(`Destination ${destinationId ? "Updated" : "Created"}`);
				await utils.destination.all.invalidate();
				if (destinationId) {
					await utils.destination.one.invalidate({ destinationId });
				}
				setOpen(false);
			})
			.catch((e) => {
				toast.error(
					`Error ${destinationId ? "Updating" : "Creating"} the Destination`,
					{
						description: e.message,
					},
				);
			});
	};

	const handleTestConnection = async (serverId?: string) => {
		const result = await form.trigger([
			"provider",
			"accessKeyId",
			"secretAccessKey",
			"bucket",
			"endpoint",
			"additionalFlags",
		]);

		if (!result) {
			const errors = form.formState.errors;
			const errorFields = Object.entries(errors)
				.map(([field, error]) => `${field}: ${error?.message}`)
				.filter(Boolean)
				.join("\n");

			toast.error("Please fill all required fields", {
				description: errorFields,
			});
			return;
		}

		const normalizedServerId =
			serverId && serverId !== "none" ? serverId : undefined;

		if (isCloud && !normalizedServerId) {
			toast.error("Please select a server");
			return;
		}

		const provider = form.getValues("provider");
		const accessKey = form.getValues("accessKeyId").trim()
			? form.getValues("accessKeyId")
			: "";
		const secretKey = form.getValues("secretAccessKey").trim()
			? form.getValues("secretAccessKey")
			: "";

		if (
			!isCloud &&
			!accessKey &&
			!secretKey &&
			!normalizedServerId &&
			!hostEnvAuthEnabled
		) {
			toast.error(
				"Please select a remote server to test IAM role authentication",
			);
			return;
		}
		const bucket = form.getValues("bucket");
		const endpoint = form.getValues("endpoint").trim();
		const region = form.getValues("region");

		const connectionParams = [
			`provider=${provider}`,
			...(accessKey && secretKey
				? ["access_key_id=<access_key>", "secret_access_key=<secret_key>"]
				: ["env_auth=true"]),
			...(endpoint ? [`endpoint=${endpoint}`] : []),
			...(region ? [`region=${region}`] : []),
		];
		const connectionString = `:s3,${connectionParams.join(",")}:${bucket}`;

		await testConnection({
			provider,
			accessKey,
			bucket,
			endpoint,
			name: "Test",
			region,
			secretAccessKey: secretKey,
			serverId: normalizedServerId,
			additionalFlags:
				form.getValues("additionalFlags")?.map((f) => f.value) ?? [],
		})
			.then(() => {
				toast.success("Connection Success");
			})
			.catch((e) => {
				toast.error("Error connecting to provider", {
					description: `${e.message}\n\nTry manually: rclone ls ${connectionString}`,
				});
			});
	};

	const textField = (
		name:
			| "name"
			| "accessKeyId"
			| "secretAccessKey"
			| "bucket"
			| "region"
			| "endpoint",
		label: string,
		placeholder: string,
		className?: string,
		description?: string,
	) => (
		<FormField
			control={form.control}
			name={name}
			render={({ field }) => (
				<FormItem className={className}>
					<FormLabel>{label}</FormLabel>
					<FormControl>
						<Input
							placeholder={placeholder}
							type={name === "secretAccessKey" ? "password" : "text"}
							autoComplete="off"
							{...field}
						/>
					</FormControl>
					{description && <FormDescription>{description}</FormDescription>}
					<FormMessage />
				</FormItem>
			)}
		/>
	);

	const errorMessage = connectionError?.message || error?.message;

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				{destinationId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="xs">
						<Plus className="size-3.5" />
						Add destination
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{destinationId ? "Edit destination" : "Add destination"}
					</DialogTitle>
				</DialogHeader>

				<Form {...form}>
					<form
						id="hook-form-destination-add"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						<div className="grid gap-4 sm:grid-cols-2">
							{textField("name", "Name", "Backups")}
							<FormField
								control={form.control}
								name="provider"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Provider</FormLabel>
										<Select onValueChange={field.onChange} value={field.value}>
											<FormControl>
												<SelectTrigger className="w-full">
													<SelectValue placeholder="Select a provider" />
												</SelectTrigger>
											</FormControl>
											<SelectContent>
												{S3_PROVIDERS.map((s3Provider) => (
													<SelectItem
														key={s3Provider.key}
														value={s3Provider.key}
													>
														{s3Provider.name}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
							{textField(
								"accessKeyId",
								`Access key ID${canUseKeyless ? " (optional)" : ""}`,
								"AKIA…",
							)}
							{textField(
								"secretAccessKey",
								`Secret access key${canUseKeyless ? " (optional)" : ""}`,
								"••••••••",
							)}
							{canUseKeyless && (
								<p className="text-xs text-muted-foreground sm:col-span-2">
									Leave both keys empty to authenticate with an IAM role (such
									as an AWS EC2 instance profile) or environment credentials.
									Only the organization owner can do this. The credentials must
									be available on each server running backups with this
									destination; the Dokploy server needs "Use this server's IAM
									role" enabled in S3 Destinations.
								</p>
							)}
							{textField("bucket", "Bucket", "dokploy-backups")}
							{textField("region", "Region", "us-east-1")}
							{textField(
								"endpoint",
								`Endpoint${selectedProvider === "AWS" ? " (optional)" : ""}`,
								"https://s3.us-east-1.amazonaws.com",
								"sm:col-span-2",
								selectedProvider === "AWS"
									? "Leave empty to use the default regional AWS endpoint."
									: undefined,
							)}
						</div>

						<div className="rounded-lg border border-border divide-y divide-border">
							<FormField
								control={form.control}
								name="encryptionEnabled"
								render={({ field }) => (
									<SwitchRow
										title="Encrypt backups"
										description="Encrypted before upload. Existing backups stay as they are."
										checked={field.value}
										onCheckedChange={field.onChange}
									/>
								)}
							/>
							{(encryptionEnabled || hasStoredKey) && (
								<FormField
									control={form.control}
									name="encryptionKey"
									render={({ field }) => (
										<FormItem className="px-4 py-3">
											<FormLabel>Encryption key</FormLabel>
											<div className="flex items-center gap-2">
												<FormControl>
													<Input
														type="password"
														enableCopyButton
														readOnly={hasStoredKey}
														placeholder="At least 16 characters"
														{...field}
													/>
												</FormControl>
												{!hasStoredKey && (
													<Button
														type="button"
														variant="secondary"
														onClick={() =>
															form.setValue(
																"encryptionKey",
																Array.from(
																	crypto.getRandomValues(new Uint8Array(32)),
																	(byte) => byte.toString(16).padStart(2, "0"),
																).join(""),
																{ shouldValidate: true },
															)
														}
													>
														<KeyRound className="size-3.5" />
														Generate
													</Button>
												)}
											</div>
											<p className="text-xs text-yellow-600 dark:text-yellow-500">
												{hasStoredKey
													? "Can't be changed. Keep a copy outside Dokploy or encrypted backups can't be restored."
													: "Can't be changed once saved. Keep a copy outside Dokploy or encrypted backups can't be restored."}
											</p>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
						</div>

						<Collapsible
							className="rounded-lg border border-border"
							defaultOpen={fields.length > 0}
						>
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Advanced
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									rclone flags
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="grid gap-2 border-t border-border px-4 py-4">
								<div className="flex items-center justify-between">
									<FormLabel>Additional flags</FormLabel>
									<Button
										type="button"
										variant="ghost"
										size="xs"
										onClick={() => append({ value: "" })}
									>
										<Plus className="size-3.5" />
										Add flag
									</Button>
								</div>
								{fields.length === 0 && (
									<p className="text-xs text-muted-foreground">
										Extra rclone flags, like --s3-sign-accept-encoding=false.
									</p>
								)}
								{fields.map((field, index) => (
									<FormField
										key={field.id}
										control={form.control}
										name={`additionalFlags.${index}.value`}
										render={({ field }) => (
											<FormItem>
												<div className="flex items-center gap-2">
													<FormControl>
														<Input
															placeholder="--s3-sign-accept-encoding=false"
															{...field}
														/>
													</FormControl>
													<Button
														type="button"
														variant="ghost"
														size="icon-sm"
														className="text-muted-foreground hover:text-destructive"
														aria-label="Remove flag"
														onClick={() => remove(index)}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</div>
												<FormMessage />
											</FormItem>
										)}
									/>
								))}
							</CollapsibleContent>
						</Collapsible>
					</form>

					{errorMessage && <p className="app-error">{errorMessage}</p>}

					<DialogFooter className="sm:justify-between">
						<div className="flex items-center gap-2">
							{showServerSelector && (
								<FormField
									control={form.control}
									name="serverId"
									render={({ field }) => (
										<Select
											onValueChange={field.onChange}
											defaultValue={field.value}
											value={field.value}
										>
											<SelectTrigger
												className="w-44"
												aria-label="Test from server"
											>
												<SelectValue
													placeholder={
														isKeyless && hostEnvAuthEnabled
															? "Dokploy server"
															: "Test from…"
													}
												/>
											</SelectTrigger>
											<SelectContent>
												{servers?.map((server) => (
													<SelectItem
														key={server.serverId}
														value={server.serverId}
													>
														{server.name}
													</SelectItem>
												))}
												{isCloud && <SelectItem value="none">None</SelectItem>}
												{!isCloud && hostEnvAuthEnabled && (
													<SelectItem value="none">Dokploy server</SelectItem>
												)}
											</SelectContent>
										</Select>
									)}
								/>
							)}
							<Button
								isLoading={isPendingConnection}
								type="button"
								variant="secondary"
								onClick={() =>
									handleTestConnection(
										isCloud ? form.getValues("serverId") : undefined,
									)
								}
							>
								<FlaskConical />
								Test
							</Button>
						</div>
						<div className="flex flex-col-reverse gap-2 sm:flex-row">
							<Button
								variant="secondary"
								type="button"
								onClick={() => setOpen(false)}
							>
								<X />
								Cancel
							</Button>
							<Button
								isLoading={isPending}
								form="hook-form-destination-add"
								type="submit"
							>
								{destinationId ? <Save /> : <Plus />}
								{destinationId ? "Save" : "Add destination"}
							</Button>
						</div>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
