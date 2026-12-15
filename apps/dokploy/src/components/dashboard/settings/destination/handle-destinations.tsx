import {
	ADDITIONAL_FLAG_ERROR,
	ADDITIONAL_FLAG_REGEX,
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
import { useEffect, useState } from "react";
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

const addDestination = z.object({
	name: z.string().min(1, "Name is required"),
	provider: z.string().min(1, "Provider is required"),
	accessKeyId: z.string().min(1, "Access Key Id is required"),
	secretAccessKey: z.string().min(1, "Secret Access Key is required"),
	bucket: z.string().min(1, "Bucket is required"),
	region: z.string(),
	endpoint: z.string().min(1, "Endpoint is required"),
	serverId: z.string().optional(),
	additionalFlags: z
		.array(
			z.object({
				value: z
					.string()
					.min(1, "Flag cannot be empty")
					.regex(ADDITIONAL_FLAG_REGEX, ADDITIONAL_FLAG_ERROR),
			}),
		)
		.optional(),
	encryptionEnabled: z.boolean(),
	encryptionKey: z.string(),
});

type AddDestination = z.infer<typeof addDestination>;

interface Props {
	destinationId?: string;
}

export const HandleDestinations = ({ destinationId }: Props) => {
	const [open, setOpen] = useState(false);
	const utils = api.useUtils();
	const { data: servers } = api.server.withSSHKey.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();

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
		resolver: zodResolver(addDestination),
	});

	const hasStoredKey = typeof destination?.encryptionKey === "string";
	const encryptionEnabled = form.watch("encryptionEnabled");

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
		await mutateAsync({
			provider: data.provider || "",
			accessKey: data.accessKeyId,
			bucket: data.bucket,
			endpoint: data.endpoint,
			name: data.name,
			region: data.region,
			secretAccessKey: data.secretAccessKey,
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

		if (isCloud && !serverId) {
			toast.error("Please select a server");
			return;
		}

		const provider = form.getValues("provider");
		const accessKey = form.getValues("accessKeyId");
		const secretKey = form.getValues("secretAccessKey");
		const bucket = form.getValues("bucket");
		const endpoint = form.getValues("endpoint");
		const region = form.getValues("region");

		const connectionString = `:s3,provider=${provider},access_key_id=${accessKey},secret_access_key=${secretKey},endpoint=${endpoint}${region ? `,region=${region}` : ""}:${bucket}`;

		await testConnection({
			provider,
			accessKey,
			bucket,
			endpoint,
			name: "Test",
			region,
			secretAccessKey: secretKey,
			serverId,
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
							{textField("accessKeyId", "Access key ID", "AKIA…")}
							{textField("secretAccessKey", "Secret access key", "••••••••")}
							{textField("bucket", "Bucket", "dokploy-backups")}
							{textField("region", "Region", "us-east-1")}
							{textField(
								"endpoint",
								"Endpoint",
								"https://s3.us-east-1.amazonaws.com",
								"sm:col-span-2",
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
											<p className="text-xs text-amber-500">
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
														className="text-muted-foreground hover:text-red-500"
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

					{errorMessage && <p className="v2-error">{errorMessage}</p>}

					<DialogFooter className="sm:justify-between">
						<div className="flex items-center gap-2">
							{isCloud && (
								<FormField
									control={form.control}
									name="serverId"
									render={({ field }) => (
										<Select
											onValueChange={field.onChange}
											defaultValue={field.value}
										>
											<SelectTrigger
												className="w-40"
												aria-label="Test from server"
											>
												<SelectValue placeholder="Test from…" />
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
								variant="ghost"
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
