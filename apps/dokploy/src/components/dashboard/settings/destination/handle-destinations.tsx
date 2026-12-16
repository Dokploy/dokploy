import {
	ADDITIONAL_FLAG_ERROR,
	ADDITIONAL_FLAG_REGEX,
	DISALLOWED_ADDITIONAL_FLAG_ERROR,
	isDisallowedAdditionalFlag,
} from "@dokploy/server/db/validations/destination";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { KeyRound, PenBoxIcon, PlusIcon, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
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
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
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

	const { mutateAsync, isError, error, isPending } = destinationId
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
		isError: isErrorConnection,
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

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger className="" asChild>
				{destinationId ? (
					<Button
						variant="ghost"
						size="icon"
						className="group hover:bg-blue-500/10 "
					>
						<PenBoxIcon className="size-3.5  text-primary group-hover:text-blue-500" />
					</Button>
				) : (
					<Button className="cursor-pointer space-x-3">
						<PlusIcon className="h-4 w-4" />
						Add Destination
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>
						{destinationId ? "Update" : "Add"} Destination
					</DialogTitle>
					<DialogDescription>
						In this section, you can configure and add new destinations for your
						backups. Please ensure that you provide the correct information to
						guarantee secure and efficient storage.
					</DialogDescription>
				</DialogHeader>
				{(isError || isErrorConnection) && (
					<AlertBlock type="error" className="w-full">
						{connectionError?.message || error?.message}
					</AlertBlock>
				)}

				<Form {...form}>
					<form
						id="hook-form-destination-add"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4 "
					>
						<FormField
							control={form.control}
							name="name"
							render={({ field }) => {
								return (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder={"S3 Bucket"} {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								);
							}}
						/>
						<FormField
							control={form.control}
							name="provider"
							render={({ field }) => {
								return (
									<FormItem>
										<FormLabel>Provider</FormLabel>
										<FormControl>
											<Select
												onValueChange={field.onChange}
												defaultValue={field.value}
												value={field.value}
											>
												<FormControl>
													<SelectTrigger>
														<SelectValue placeholder="Select a S3 Provider" />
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
										</FormControl>
										<FormMessage />
									</FormItem>
								);
							}}
						/>

						<FormField
							control={form.control}
							name="accessKeyId"
							render={({ field }) => {
								return (
									<FormItem>
										<FormLabel>
											Access Key Id{canUseKeyless ? " (Optional)" : ""}
										</FormLabel>
										<FormControl>
											<Input placeholder={"xcas41dasde"} {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								);
							}}
						/>
						<FormField
							control={form.control}
							name="secretAccessKey"
							render={({ field }) => (
								<FormItem>
									<div className="space-y-0.5">
										<FormLabel>
											Secret Access Key{canUseKeyless ? " (Optional)" : ""}
										</FormLabel>
									</div>
									<FormControl>
										<Input placeholder={"asd123asdasw"} {...field} />
									</FormControl>
									{canUseKeyless && (
										<FormDescription>
											Leave both keys empty to authenticate using an IAM role
											(such as an AWS EC2 instance profile) or environment
											credentials. Only the organization owner can do this. The
											credentials must be available on each server running
											backups with this destination; the Dokploy server needs
											"Use this server's IAM role" enabled in S3 Destinations.
										</FormDescription>
									)}
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="bucket"
							render={({ field }) => (
								<FormItem>
									<div className="space-y-0.5">
										<FormLabel>Bucket</FormLabel>
									</div>
									<FormControl>
										<Input placeholder={"dokploy-bucket"} {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="region"
							render={({ field }) => (
								<FormItem>
									<div className="space-y-0.5">
										<FormLabel>Region</FormLabel>
									</div>
									<FormControl>
										<Input placeholder={"us-east-1"} {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="endpoint"
							render={({ field }) => (
								<FormItem>
									<FormLabel>
										Endpoint{selectedProvider === "AWS" ? " (Optional)" : ""}
									</FormLabel>
									<FormControl>
										<Input
											placeholder={"https://us.bucket.aws/s3"}
											{...field}
										/>
									</FormControl>
									{selectedProvider === "AWS" && (
										<FormDescription>
											Optional for AWS S3. Leave empty to use the default
											regional AWS endpoint.
										</FormDescription>
									)}
									<FormMessage />
								</FormItem>
							)}
						/>
						<div className="flex flex-col gap-2">
							<div className="flex items-center justify-between">
								<FormLabel>Additional Flags (Optional)</FormLabel>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => append({ value: "" })}
								>
									<PlusIcon className="size-4" />
									Add Flag
								</Button>
							</div>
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
													size="icon"
													onClick={() => remove(index)}
												>
													<Trash2 className="size-4 text-muted-foreground" />
												</Button>
											</div>
											<FormMessage />
										</FormItem>
									)}
								/>
							))}
						</div>
						<FormField
							control={form.control}
							name="encryptionEnabled"
							render={({ field }) => (
								<FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
									<div className="space-y-0.5">
										<FormLabel>Encrypt backups</FormLabel>
										<FormDescription>
											Encrypts backups before they are uploaded to this
											destination.
										</FormDescription>
									</div>
									<FormControl>
										<Switch
											checked={field.value}
											onCheckedChange={field.onChange}
										/>
									</FormControl>
								</FormItem>
							)}
						/>
						{(encryptionEnabled || hasStoredKey) && (
							<>
								<FormField
									control={form.control}
									name="encryptionKey"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Encryption Key</FormLabel>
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
														<KeyRound className="size-4" />
														Generate
													</Button>
												)}
											</div>
											<FormDescription>
												{hasStoredKey
													? "The key cannot be changed once saved. To use a different key, create a new destination."
													: "Generate a key or paste your own. It cannot be changed once saved."}
											</FormDescription>
											<FormMessage />
										</FormItem>
									)}
								/>
								<AlertBlock type="warning">
									Store this key outside Dokploy. Without it, encrypted backups
									cannot be restored.
								</AlertBlock>
								{encryptionEnabled && (
									<AlertBlock type="info">
										New backups are encrypted; existing backups stay as they
										are.
									</AlertBlock>
								)}
							</>
						)}
					</form>

					<DialogFooter
						className={cn(
							showServerSelector ? "flex-col!" : "flex-row",
							"flex w-full  justify-between! gap-4",
						)}
					>
						{showServerSelector ? (
							<div className="flex flex-col gap-4 border p-2 rounded-lg">
								<span className="text-sm text-muted-foreground">
									{isCloud
										? "Select a server to test the destination. If you don't have a server choose the default one."
										: hostEnvAuthEnabled
											? "Select where to test IAM role / environment authentication."
											: "Select a remote server to test IAM role / environment authentication."}
								</span>
								<FormField
									control={form.control}
									name="serverId"
									render={({ field }) => (
										<FormItem>
											<FormLabel>
												Server{isCloud ? " (Optional)" : ""}
											</FormLabel>
											<FormControl>
												<Select
													onValueChange={field.onChange}
													defaultValue={field.value}
													value={field.value}
												>
													<SelectTrigger className="w-full">
														<SelectValue
															placeholder={
																isKeyless && hostEnvAuthEnabled
																	? "Dokploy server"
																	: "Select a server"
															}
														/>
													</SelectTrigger>
													<SelectContent>
														<SelectGroup>
															<SelectLabel>Servers</SelectLabel>
															{servers?.map((server) => (
																<SelectItem
																	key={server.serverId}
																	value={server.serverId}
																>
																	{server.name}
																</SelectItem>
															))}
															{isCloud && (
																<SelectItem value={"none"}>None</SelectItem>
															)}
															{!isCloud && hostEnvAuthEnabled && (
																<SelectItem value={"none"}>
																	Dokploy server
																</SelectItem>
															)}
														</SelectGroup>
													</SelectContent>
												</Select>
											</FormControl>

											<FormMessage />
										</FormItem>
									)}
								/>
								<Button
									type="button"
									variant={"secondary"}
									isLoading={isPendingConnection}
									onClick={async () => {
										await handleTestConnection(form.getValues("serverId"));
									}}
								>
									Test Connection
								</Button>
							</div>
						) : (
							<Button
								isLoading={isPendingConnection}
								type="button"
								variant="secondary"
								onClick={async () => {
									await handleTestConnection();
								}}
							>
								Test connection
							</Button>
						)}

						<Button
							isLoading={isPending}
							form="hook-form-destination-add"
							type="submit"
						>
							{destinationId ? "Update" : "Create"}
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
