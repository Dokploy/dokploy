import { cronExpressionSchema } from "@dokploy/server/db/validations/cron";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Lock, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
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
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import type { CacheType } from "../domains/handle-domain";
import {
	ComposeServiceField,
	ScheduleFormField,
	SwitchRow,
} from "../schedules/schedule-fields";

const formSchema = z
	.object({
		name: z.string().min(1, "Name is required"),
		cronExpression: cronExpressionSchema,
		volumeName: z
			.string()
			.min(1, "Volume name is required")
			.regex(
				/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
				"Invalid volume name. Use letters, numbers, '._-' and start with a letter/number.",
			),
		prefix: z.string(),
		keepLatestCount: z.coerce
			.number()
			.int()
			.gte(1, "Must be at least 1")
			.optional()
			.nullable(),
		turnOff: z.boolean().default(false),
		enabled: z.boolean().default(true),
		serviceType: z.enum([
			"application",
			"compose",
			"postgres",
			"mariadb",
			"mongo",
			"mysql",
			"redis",
			"libsql",
		]),
		serviceName: z.string(),
		destinationId: z.string().min(1, "Destination required"),
	})
	.superRefine((data, ctx) => {
		if (data.serviceType === "compose" && !data.serviceName) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Service name is required",
				path: ["serviceName"],
			});
		}

		if (data.serviceType === "compose" && !data.serviceName) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Service name is required",
				path: ["serviceName"],
			});
		}
	});

interface Props {
	id?: string;
	volumeBackupId?: string;
	volumeBackupType?:
		| "application"
		| "compose"
		| "postgres"
		| "mariadb"
		| "mongo"
		| "mysql"
		| "redis";
}

export const HandleVolumeBackups = ({
	id,
	volumeBackupId,
	volumeBackupType,
}: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const [cacheType, setCacheType] = useState<CacheType>("cache");
	const [keepLatestCountInput, setKeepLatestCountInput] = useState("");

	const utils = api.useUtils();
	const form = useForm({
		resolver: zodResolver(formSchema),
		defaultValues: {
			name: "",
			cronExpression: "",
			volumeName: "",
			prefix: "",
			keepLatestCount: undefined,
			turnOff: false,
			enabled: true,
			serviceName: "",
			serviceType: volumeBackupType,
		},
	});

	const serviceTypeForm = volumeBackupType;
	const { data: destinations } = api.destination.volumeBackupOptions.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const selectedDestinationId = form.watch("destinationId");
	const selectedDestination = destinations?.find(
		(destination) => destination.destinationId === selectedDestinationId,
	);
	const { data: volumeBackup } = api.volumeBackups.one.useQuery(
		{ volumeBackupId: volumeBackupId || "" },
		{ enabled: !!volumeBackupId },
	);

	const { data: mounts } = api.mounts.allNamedByApplicationId.useQuery(
		{ applicationId: id || "" },
		{ enabled: !!id && volumeBackupType === "application" },
	);

	const {
		data: services,
		isFetching: isLoadingServices,
		error: errorServices,
		refetch: refetchServices,
	} = api.compose.loadServices.useQuery(
		{
			composeId: id || "",
			type: cacheType,
		},
		{
			retry: false,
			refetchOnWindowFocus: false,
			enabled: !!id && volumeBackupType === "compose",
		},
	);

	const serviceName = form.watch("serviceName");

	const { data: mountsByService } = api.compose.loadMountsByService.useQuery(
		{
			composeId: id || "",
			serviceName,
		},
		{
			enabled:
				!!id &&
				volumeBackupType === "compose" &&
				!!serviceName &&
				!!permissions?.service.create,
		},
	);

	useEffect(() => {
		if (volumeBackupId && volumeBackup) {
			form.reset({
				name: volumeBackup.name,
				cronExpression: volumeBackup.cronExpression,
				volumeName: volumeBackup.volumeName || "",
				prefix: volumeBackup.prefix,
				keepLatestCount: volumeBackup.keepLatestCount || undefined,
				turnOff: volumeBackup.turnOff,
				enabled: volumeBackup.enabled || false,
				serviceName: volumeBackup.serviceName || "",
				destinationId: volumeBackup.destinationId,
				serviceType: volumeBackup.serviceType,
			});
			setKeepLatestCountInput(
				volumeBackup.keepLatestCount !== null &&
					volumeBackup.keepLatestCount !== undefined
					? String(volumeBackup.keepLatestCount)
					: "",
			);
		}
	}, [form, volumeBackup, volumeBackupId]);

	const detectedVolumes =
		(volumeBackupType === "compose" ? mountsByService : mounts)
			?.map((mount) => mount.Name)
			.filter((name): name is string => !!name) ?? [];

	const { mutateAsync, isPending } = volumeBackupId
		? api.volumeBackups.update.useMutation()
		: api.volumeBackups.create.useMutation();

	const onSubmit = async (values: z.infer<typeof formSchema>) => {
		if (!id && !volumeBackupId) return;

		const preparedKeepLatestCount =
			keepLatestCountInput === "" ? null : (values.keepLatestCount ?? null);

		await mutateAsync({
			...values,
			keepLatestCount: preparedKeepLatestCount ?? undefined,
			destinationId: values.destinationId,
			volumeBackupId: volumeBackupId || "",
			serviceType: volumeBackupType,
			...(volumeBackupType === "application" && {
				applicationId: id || "",
			}),
			...(volumeBackupType === "compose" && {
				composeId: id || "",
			}),
			...(volumeBackupType === "postgres" && {
				serverId: id || "",
			}),
			...(volumeBackupType === "postgres" && {
				postgresId: id || "",
			}),
			...(volumeBackupType === "mariadb" && {
				mariadbId: id || "",
			}),
			...(volumeBackupType === "mongo" && {
				mongoId: id || "",
			}),
			...(volumeBackupType === "mysql" && {
				mysqlId: id || "",
			}),
			...(volumeBackupType === "redis" && {
				redisId: id || "",
			}),
		})
			.then(() => {
				toast.success(
					`Volume backup ${volumeBackupId ? "updated" : "created"} successfully`,
				);
				utils.volumeBackups.list.invalidate({
					id,
					volumeBackupType,
				});
				setIsOpen(false);
			})
			.catch((error) => {
				toast.error(
					error instanceof Error ? error.message : "An unknown error occurred",
				);
			});
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				{volumeBackupId ? (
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
						Add backup
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>
						{volumeBackupId ? "Edit volume backup" : "New volume backup"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-volume-backup"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid gap-5"
					>
						{serviceTypeForm === "compose" && (
							<ComposeServiceField
								formControl={form.control}
								services={services}
								isLoading={isLoadingServices}
								error={errorServices}
								onRefresh={() => {
									if (cacheType === "fetch") {
										refetchServices();
									} else {
										setCacheType("fetch");
									}
								}}
							/>
						)}

						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder="Uploads nightly" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>

							<FormField
								control={form.control}
								name="volumeName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Volume</FormLabel>
										<FormControl>
											<Input
												placeholder="my-volume"
												className="font-mono"
												{...field}
											/>
										</FormControl>
										{detectedVolumes.length > 0 && (
											<div className="flex flex-wrap gap-1.5">
												{detectedVolumes.map((volume) => (
													<button
														key={volume}
														type="button"
														onClick={() =>
															form.setValue("volumeName", volume, {
																shouldValidate: true,
															})
														}
														className={cn(
															"h-6 rounded-md border px-2 font-mono text-[11px] transition-colors",
															field.value === volume
																? "border-muted-foreground/30 bg-muted text-foreground"
																: "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
														)}
													>
														{volume}
													</button>
												))}
											</div>
										)}
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<ScheduleFormField
							name="cronExpression"
							formControl={form.control}
						/>

						<div className="grid gap-4 sm:grid-cols-[1.4fr_1fr_6rem]">
							<FormField
								control={form.control}
								name="destinationId"
								render={({ field }) => (
									<FormItem>
										<FormLabel className="flex items-center gap-2">
											Destination
											{selectedDestination?.encryptionEnabled && (
												<Lock
													className="size-3 text-muted-foreground"
													aria-label="Encrypted"
												/>
											)}
										</FormLabel>
										<Select onValueChange={field.onChange} value={field.value}>
											<FormControl>
												<SelectTrigger>
													<SelectValue placeholder="Select" />
												</SelectTrigger>
											</FormControl>
											<SelectContent>
												{destinations?.map((destination) => (
													<SelectItem
														key={destination.destinationId}
														value={destination.destinationId}
													>
														{destination.name}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="prefix"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Prefix</FormLabel>
										<FormControl>
											<Input
												placeholder="dokploy/"
												className="font-mono"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="keepLatestCount"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Keep</FormLabel>
										<FormControl>
											<Input
												{...field}
												type="number"
												min={1}
												autoComplete="off"
												placeholder="All"
												value={keepLatestCountInput}
												onChange={(e) => {
													const raw = e.target.value;
													setKeepLatestCountInput(raw);
													if (raw === "") {
														field.onChange(undefined);
													} else if (/^\d+$/.test(raw)) {
														field.onChange(Number(raw));
													}
												}}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<div className="divide-y divide-border rounded-lg border border-border">
							<FormField
								control={form.control}
								name="turnOff"
								render={({ field }) => (
									<SwitchRow
										title="Stop service during backup"
										description="Avoids corrupted files, but the service is down while it runs."
										checked={field.value ?? false}
										onCheckedChange={field.onChange}
									/>
								)}
							/>
							<FormField
								control={form.control}
								name="enabled"
								render={({ field }) => (
									<SwitchRow
										title="Enabled"
										description="Run on the schedule above."
										checked={field.value ?? false}
										onCheckedChange={field.onChange}
									/>
								)}
							/>
						</div>
					</form>
				</Form>
				<DialogFooter>
					<Button variant="secondary" onClick={() => setIsOpen(false)}>
						Cancel
					</Button>
					<Button
						form="hook-form-volume-backup"
						type="submit"
						isLoading={isPending}
					>
						{!volumeBackupId && <Plus />}
						{volumeBackupId ? "Save" : "Create"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
