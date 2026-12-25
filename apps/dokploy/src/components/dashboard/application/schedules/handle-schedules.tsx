import { cronExpressionSchema } from "@dokploy/server/db/validations/cron";
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { CheckIcon, ChevronsUpDown, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CodeEditor } from "~/components/shared/code-editor";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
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
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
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
} from "./schedule-fields";
import { getTimezoneLabel, TIMEZONES } from "./timezones";

const DATABASE_TYPES = [
	"postgres",
	"mysql",
	"mariadb",
	"mongo",
	"redis",
	"libsql",
] as const;

const SCHEDULE_TYPES = [
	"application",
	"compose",
	"server",
	"dokploy-server",
	...DATABASE_TYPES,
] as const;

export type ScheduleType = (typeof SCHEDULE_TYPES)[number];

const isDatabase = (type?: ScheduleType) =>
	DATABASE_TYPES.some((databaseType) => databaseType === type);

const runsCommand = (type?: ScheduleType) =>
	type === "application" || type === "compose" || isDatabase(type);

const COMMAND_PLACEHOLDERS: Partial<Record<ScheduleType, string>> = {
	postgres: 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "VACUUM ANALYZE"',
	mysql: 'mysql -u root -p"$MYSQL_ROOT_PASSWORD" -e "SELECT 1"',
	mariadb: 'mariadb -u root -p"$MARIADB_ROOT_PASSWORD" -e "SELECT 1"',
	mongo:
		'mongosh -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --eval "db.stats()"',
	redis: 'redis-cli -a "$REDIS_PASSWORD" DBSIZE',
	libsql: "ls -lh /var/lib/sqld",
};

const formSchema = z
	.object({
		name: z.string().min(1, "Name is required"),
		cronExpression: cronExpressionSchema,
		shellType: z.enum(["bash", "sh"]).default("bash"),
		command: z.string(),
		enabled: z.boolean().default(true),
		serviceName: z.string(),
		scheduleType: z.enum(SCHEDULE_TYPES),
		script: z.string(),
		timezone: z.string().optional(),
	})
	.superRefine((data, ctx) => {
		if (data.scheduleType === "compose" && !data.serviceName) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Service name is required",
				path: ["serviceName"],
			});
		}

		if (
			(data.scheduleType === "dokploy-server" ||
				data.scheduleType === "server") &&
			!data.script
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Script is required",
				path: ["script"],
			});
		}

		if (runsCommand(data.scheduleType) && !data.command) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Command is required",
				path: ["command"],
			});
		}
	});

interface Props {
	id?: string;
	scheduleId?: string;
	scheduleType?: ScheduleType;
}

export const HandleSchedules = ({ id, scheduleId, scheduleType }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const [cacheType, setCacheType] = useState<CacheType>("cache");
	const utils = api.useUtils();
	const form = useForm({
		resolver: standardSchemaResolver(formSchema),
		defaultValues: {
			name: "",
			cronExpression: "",
			shellType: isDatabase(scheduleType) ? "sh" : "bash",
			command: "",
			enabled: true,
			serviceName: "",
			scheduleType: scheduleType || "application",
			script: "",
			timezone: undefined,
		},
	});

	const scheduleTypeForm = form.watch("scheduleType");

	const { data: schedule } = api.schedule.one.useQuery(
		{ scheduleId: scheduleId || "" },
		{ enabled: !!scheduleId },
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
			enabled: !!id && scheduleType === "compose",
		},
	);

	useEffect(() => {
		if (scheduleId && schedule) {
			form.reset({
				name: schedule.name,
				cronExpression: schedule.cronExpression,
				shellType: schedule.shellType,
				command: schedule.command,
				enabled: schedule.enabled,
				serviceName: schedule.serviceName || "",
				scheduleType: schedule.scheduleType,
				script: schedule.script || "",
				timezone: schedule.timezone || undefined,
			});
		}
	}, [form, schedule, scheduleId]);

	const { mutateAsync, isPending } = scheduleId
		? api.schedule.update.useMutation()
		: api.schedule.create.useMutation();

	const onSubmit = async (values: z.output<typeof formSchema>) => {
		if (!id && !scheduleId) return;

		await mutateAsync({
			...values,
			scheduleId: scheduleId || "",
			...(scheduleType === "application" && {
				applicationId: id || "",
			}),
			...(scheduleType === "compose" && {
				composeId: id || "",
			}),
			...(isDatabase(scheduleType) && { [`${scheduleType}Id`]: id || "" }),
			...(scheduleType === "server" && {
				serverId: id || "",
			}),
			...(scheduleType === "dokploy-server" && {
				userId: id || "",
			}),
		})
			.then(() => {
				toast.success(
					`Schedule ${scheduleId ? "updated" : "created"} successfully`,
				);
				utils.schedule.list.invalidate({
					id,
					scheduleType,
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
				{scheduleId ? (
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
						Add schedule
					</Button>
				)}
			</DialogTrigger>
			<DialogContent
				className={cn(
					scheduleTypeForm === "dokploy-server" || scheduleTypeForm === "server"
						? "sm:max-w-2xl"
						: "sm:max-w-lg",
				)}
			>
				<DialogHeader>
					<DialogTitle>
						{scheduleId ? "Edit schedule" : "New schedule"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-schedule"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid gap-5"
					>
						{scheduleTypeForm === "compose" && (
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

						<FormField
							control={form.control}
							name="name"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Name</FormLabel>
									<FormControl>
										<Input placeholder="Nightly cleanup" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>

						<ScheduleFormField
							name="cronExpression"
							formControl={form.control}
						/>

						<FormField
							control={form.control}
							name="timezone"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Timezone</FormLabel>
									<Popover>
										<PopoverTrigger asChild>
											<FormControl>
												<Button
													variant="outline"
													className="w-full justify-between"
												>
													{getTimezoneLabel(field.value)}
													<ChevronsUpDown className="size-4 shrink-0 opacity-50" />
												</Button>
											</FormControl>
										</PopoverTrigger>
										<PopoverContent className="w-[400px] p-0" align="start">
											<Command>
												<CommandInput
													placeholder="Search timezone"
													className="h-9"
												/>
												<CommandList>
													<CommandEmpty>No timezone found.</CommandEmpty>
													<ScrollArea className="h-72">
														{Object.entries(TIMEZONES).map(
															([region, zones]) => (
																<CommandGroup key={region} heading={region}>
																	{zones.map((tz) => (
																		<CommandItem
																			key={tz.value}
																			value={`${region} ${tz.label} ${tz.value}`}
																			onSelect={() => field.onChange(tz.value)}
																		>
																			{tz.value}
																			<CheckIcon
																				className={cn(
																					"ml-auto size-4",
																					field.value === tz.value
																						? "opacity-100"
																						: "opacity-0",
																				)}
																			/>
																		</CommandItem>
																	))}
																</CommandGroup>
															),
														)}
													</ScrollArea>
												</CommandList>
											</Command>
										</PopoverContent>
									</Popover>
									<FormMessage />
								</FormItem>
							)}
						/>

						{runsCommand(scheduleTypeForm) && (
							<div className="grid gap-2">
								<FormLabel>Command</FormLabel>
								<div className="flex gap-2">
									<FormField
										control={form.control}
										name="shellType"
										render={({ field }) => (
											<FormItem className="w-24 shrink-0">
												<Select
													onValueChange={field.onChange}
													value={field.value}
												>
													<FormControl>
														<SelectTrigger aria-label="Shell">
															<SelectValue />
														</SelectTrigger>
													</FormControl>
													<SelectContent>
														<SelectItem value="bash">bash</SelectItem>
														<SelectItem value="sh">sh</SelectItem>
													</SelectContent>
												</Select>
											</FormItem>
										)}
									/>
									<FormField
										control={form.control}
										name="command"
										render={({ field }) => (
											<FormItem className="flex-1">
												<FormControl>
													<Input
														placeholder={
															COMMAND_PLACEHOLDERS[scheduleTypeForm] ??
															"npm run cleanup"
														}
														className="font-mono"
														{...field}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								</div>
							</div>
						)}

						{(scheduleTypeForm === "dokploy-server" ||
							scheduleTypeForm === "server") && (
							<FormField
								control={form.control}
								name="script"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Script</FormLabel>
										<FormControl>
											<CodeEditor
												language="shell"
												placeholder={
													'# Runs on the server\necho "Hello, world!"'
												}
												className="h-[min(16rem,calc(90dvh-31rem))] min-h-24 font-mono"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}

						<div className="rounded-lg border border-border">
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
					<Button form="hook-form-schedule" type="submit" isLoading={isPending}>
						{!scheduleId && <Plus />}
						{scheduleId ? "Save" : "Create"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
