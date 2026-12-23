import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, Database, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CreateMenuItemContent } from "~/components/dashboard/project/create-menu-item";
import {
	LibsqlIcon,
	MariadbIcon,
	MongodbIcon,
	MysqlIcon,
	PostgresqlIcon,
	RedisIcon,
} from "~/components/icons/data-tools-icons";
import { BillingLink } from "~/components/shared/alert-block";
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
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { slugify } from "~/lib/slug";
import { api } from "~/utils/api";
import { APP_NAME_MESSAGE, APP_NAME_REGEX } from "~/utils/schema";

type DbType = z.infer<typeof mySchema>["type"];

const dockerImageDefaultPlaceholder: Record<DbType, string> = {
	mongo: "mongo:8",
	libsql: "ghcr.io/tursodatabase/libsql-server:v0.24.32",
	mariadb: "mariadb:11",
	mysql: "mysql:8",
	postgres: "postgres:18",
	redis: "redis:8",
};

const databasesUserDefaultPlaceholder: Record<
	Exclude<DbType, "redis">,
	string
> = {
	libsql: "libsql",
	mariadb: "mariadb",
	mongo: "mongo",
	mysql: "mysql",
	postgres: "postgres",
};

const baseDatabaseSchema = z.object({
	name: z.string().min(1, "Name required"),
	appName: z
		.string()
		.min(1, {
			message: "App name is required",
		})
		.regex(APP_NAME_REGEX, {
			message: APP_NAME_MESSAGE,
		}),
	databasePassword: z
		.string()
		.regex(/^[a-zA-Z0-9@#%^&*()_+\-=[\]{}|;:,.<>?~`]*$/, {
			message:
				"Password contains invalid characters. Please avoid: $ ! ' \" \\ / and space characters for database compatibility",
		}),
	dockerImage: z.string(),
	description: z.string().nullable(),
	serverId: z.string().nullable(),
});

const mySchema = z
	.discriminatedUnion("type", [
		z
			.object({
				type: z.literal("libsql"),
				dockerImage: z
					.string()
					.default("ghcr.io/tursodatabase/libsql-server:v0.24.32"),
				databaseUser: z.string().default("libsql"),
				sqldNode: z.enum(["primary", "replica"]).default("primary"),
				sqldPrimaryUrl: z.string().optional(),
				enableNamespaces: z.boolean().default(false),
			})
			.merge(baseDatabaseSchema),
		z
			.object({
				type: z.literal("mariadb"),
				dockerImage: z.string().default("mariadb:4"),
				databaseRootPassword: z
					.string()
					.regex(/^[a-zA-Z0-9@#%^&*()_+\-=[\]{}|;:,.<>?~`]*$/, {
						message:
							"Password contains invalid characters. Please avoid: $ ! ' \" \\ / and space characters for database compatibility",
					})
					.optional(),
				databaseUser: z.string().default("mariadb"),
				databaseName: z.string().default("mariadb"),
			})
			.merge(baseDatabaseSchema),
		z
			.object({
				type: z.literal("mongo"),
				databaseUser: z.string().default("mongo"),
				replicaSets: z.boolean().default(false),
			})
			.merge(baseDatabaseSchema),
		z
			.object({
				type: z.literal("mysql"),
				databaseRootPassword: z
					.string()
					.regex(/^[a-zA-Z0-9@#%^&*()_+\-=[\]{}|;:,.<>?~`]*$/, {
						message:
							"Password contains invalid characters. Please avoid: $ ! ' \" \\ / and space characters for database compatibility",
					})
					.optional(),
				databaseUser: z.string().default("mysql"),
				databaseName: z.string().default("mysql"),
			})
			.merge(baseDatabaseSchema),
		z
			.object({
				type: z.literal("postgres"),
				databaseName: z.string().default("postgres"),
				databaseUser: z.string().default("postgres"),
			})
			.merge(baseDatabaseSchema),
		z
			.object({
				type: z.literal("redis"),
			})
			.merge(baseDatabaseSchema),
	])
	.superRefine((data, ctx) => {
		if (data.type === "libsql") {
			if (data.sqldNode === "replica" && !data.sqldPrimaryUrl) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["sqldPrimaryUrl"],
					message: "sqldPrimaryUrl is required when sqldNode is 'replica'.",
				});
			}
			if (data.sqldNode !== "replica" && data.sqldPrimaryUrl) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["sqldPrimaryUrl"],
					message:
						"sqldPrimaryUrl should not be provided when sqldNode is not 'replica'.",
				});
			}
		}
	});

const databasesMap = {
	postgres: {
		icon: <PostgresqlIcon className="size-5" />,
		label: "PostgreSQL",
	},
	mongo: {
		icon: <MongodbIcon className="size-5" />,
		label: "MongoDB",
	},
	mariadb: {
		icon: <MariadbIcon className="size-5" />,
		label: "MariaDB",
	},
	mysql: {
		icon: <MysqlIcon className="size-5" />,
		label: "MySQL",
	},
	redis: {
		icon: <RedisIcon className="size-5" />,
		label: "Redis",
	},
	libsql: {
		icon: <LibsqlIcon className="size-5" />,
		label: "libSQL",
	},
};

type AddDatabase = z.infer<typeof mySchema>;

interface Props {
	trigger?: React.ReactNode;
	onClose?: () => void;
	environmentId: string;
	projectName?: string;
}

export const AddDatabase = ({
	trigger,
	onClose,
	environmentId,
	projectName,
}: Props) => {
	const utils = api.useUtils();
	const [visible, setVisible] = useState(false);
	const wasOpen = useRef(false);
	useEffect(() => {
		if (wasOpen.current && !visible) onClose?.();
		wasOpen.current = visible;
	}, [visible, onClose]);
	const slug = slugify(projectName);
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: webServerSettings } =
		api.settings.getWebServerSettings.useQuery();
	const showLocalOption = !isCloud && !webServerSettings?.remoteServersOnly;
	const { data: servers } = api.server.withSSHKey.useQuery();
	const libsqlMutation = api.libsql.create.useMutation();
	const mariadbMutation = api.mariadb.create.useMutation();
	const mongoMutation = api.mongo.create.useMutation();
	const mysqlMutation = api.mysql.create.useMutation();
	const postgresMutation = api.postgres.create.useMutation();
	const redisMutation = api.redis.create.useMutation();

	// Get environment data to extract projectId
	const { data: environment } = api.environment.one.useQuery({ environmentId });

	const hasServers = servers && servers.length > 0;
	// Show dropdown logic based on cloud environment
	// Cloud: show only if there are remote servers (no Dokploy option)
	// Self-hosted: show only if there are remote servers (Dokploy is default, hide if no remote servers)
	const shouldShowServerDropdown = hasServers;

	const form = useForm({
		defaultValues: {
			type: "postgres",
			dockerImage: "",
			name: "",
			appName: `${slug}-`,
			databasePassword: "",
			description: "",
			databaseName: "",
			databaseUser: "",
			serverId: null,
		},
		resolver: zodResolver(mySchema),
	});
	const sqldNode = form.watch("sqldNode");
	const type = form.watch("type");
	const activeMutation = {
		libsql: libsqlMutation,
		mariadb: mariadbMutation,
		mongo: mongoMutation,
		mysql: mysqlMutation,
		postgres: postgresMutation,
		redis: redisMutation,
	};

	const onSubmit = async (data: AddDatabase) => {
		const defaultDockerImage =
			data.dockerImage || dockerImageDefaultPlaceholder[data.type];

		let promise: Promise<unknown> | null = null;
		const commonParams = {
			name: data.name,
			appName: data.appName,
			dockerImage: defaultDockerImage,
			serverId: data.serverId === "dokploy" ? undefined : data.serverId,
			environmentId,
			description: data.description,
		};

		if (data.type === "libsql") {
			promise = libsqlMutation.mutateAsync({
				...commonParams,
				sqldNode: data.sqldNode,
				sqldPrimaryUrl: data.sqldPrimaryUrl ?? null,
				enableNamespaces: data.enableNamespaces,
				databasePassword: data.databasePassword,
				databaseUser:
					data.databaseUser || databasesUserDefaultPlaceholder[data.type],
				serverId: data.serverId === "dokploy" ? null : data.serverId,
			});
		} else if (data.type === "mariadb") {
			promise = mariadbMutation.mutateAsync({
				...commonParams,
				databasePassword: data.databasePassword,
				databaseRootPassword: data.databaseRootPassword || "",
				databaseName: data.databaseName || "mariadb",
				databaseUser:
					data.databaseUser || databasesUserDefaultPlaceholder[data.type],
				serverId: data.serverId === "dokploy" ? null : data.serverId,
			});
		} else if (data.type === "mongo") {
			promise = mongoMutation.mutateAsync({
				...commonParams,
				databasePassword: data.databasePassword,
				databaseUser:
					data.databaseUser || databasesUserDefaultPlaceholder[data.type],
				serverId: data.serverId === "dokploy" ? null : data.serverId,
				replicaSets: data.replicaSets,
			});
		} else if (data.type === "mysql") {
			promise = mysqlMutation.mutateAsync({
				...commonParams,
				databasePassword: data.databasePassword,
				databaseName: data.databaseName || "mysql",
				databaseUser:
					data.databaseUser || databasesUserDefaultPlaceholder[data.type],
				serverId: data.serverId === "dokploy" ? null : data.serverId,
				databaseRootPassword: data.databaseRootPassword || "",
			});
		} else if (data.type === "postgres") {
			promise = postgresMutation.mutateAsync({
				...commonParams,
				databasePassword: data.databasePassword,
				databaseName: data.databaseName || "postgres",
				databaseUser:
					data.databaseUser || databasesUserDefaultPlaceholder[data.type],
				serverId: data.serverId === "dokploy" ? null : data.serverId,
			});
		} else if (data.type === "redis") {
			promise = redisMutation.mutateAsync({
				...commonParams,
				databasePassword: data.databasePassword,
				serverId: data.serverId === "dokploy" ? null : data.serverId,
			});
		}

		if (promise) {
			await promise
				.then(async () => {
					toast.success("Database Created");
					form.reset({
						type: "postgres",
						dockerImage: "",
						name: "",
						appName: `${slug}-`,
						databasePassword: "",
						description: "",
						databaseName: "",
						databaseUser: "",
					});
					setVisible(false);
					// Invalidate the project query to refresh the environment data
					await utils.environment.one.invalidate({
						environmentId,
					});
				})
				.catch(() => {
					toast.error("Error creating a database");
				});
		}
	};

	return (
		<Dialog open={visible} onOpenChange={setVisible}>
			{trigger ? (
				<DialogTrigger asChild>{trigger}</DialogTrigger>
			) : (
				<DialogTrigger className="w-full">
					<DropdownMenuItem
						className="w-full cursor-pointer"
						onSelect={(e) => e.preventDefault()}
					>
						<CreateMenuItemContent icon={Database} label="Database" />
					</DropdownMenuItem>
				</DialogTrigger>
			)}
			<DialogContent className="md:max-h-[90vh] sm:max-w-xl" resizeKey={type}>
				<DialogHeader>
					<DialogTitle>New database</DialogTitle>
				</DialogHeader>

				<Form {...form}>
					<form
						id="hook-form"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-5"
					>
						<FormField
							control={form.control}
							defaultValue={form.control._defaultValues.type}
							name="type"
							render={({ field }) => (
								<FormItem>
									<FormControl>
										<RadioGroup
											onValueChange={field.onChange}
											defaultValue={field.value}
											className="grid grid-cols-2 gap-2 sm:grid-cols-3"
										>
											{Object.entries(databasesMap).map(([key, value]) => (
												<Label
													key={key}
													htmlFor={`db-${key}`}
													className="flex h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 text-sm font-medium transition-colors hover:bg-accent has-data-[state=checked]:border-muted-foreground/30 has-data-[state=checked]:bg-muted"
												>
													<RadioGroupItem
														value={key}
														id={`db-${key}`}
														className="sr-only"
													/>
													{value.icon}
													{value.label}
												</Label>
											))}
										</RadioGroup>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>

						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input
												placeholder={`My ${databasesMap[type].label}`}
												{...field}
												onChange={(e) => {
													const val = e.target.value || "";
													const serviceName = slugify(val.trim());
													form.setValue("appName", `${slug}-${serviceName}`);
													field.onChange(val);
												}}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="appName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Service name</FormLabel>
										<FormControl>
											<Input
												placeholder="my-app"
												className="font-mono"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							{shouldShowServerDropdown && (
								<FormField
									control={form.control}
									name="serverId"
									render={({ field }) => (
										<FormItem className="sm:col-span-2">
											<FormLabel>Server</FormLabel>
											<Select
												onValueChange={field.onChange}
												defaultValue={
													field.value ||
													(showLocalOption ? "dokploy" : undefined)
												}
											>
												<SelectTrigger>
													<SelectValue
														placeholder={
															showLocalOption ? "Dokploy" : "Select a server"
														}
													/>
												</SelectTrigger>
												<SelectContent>
													{showLocalOption && (
														<SelectItem value="dokploy">Dokploy</SelectItem>
													)}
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
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
							{type === "libsql" && (
								<FormField
									control={form.control}
									name="sqldNode"
									render={({ field }) => (
										<FormItem className="sm:col-span-2">
											<FormLabel>Node</FormLabel>
											<Select
												onValueChange={field.onChange}
												defaultValue={field.value || "primary"}
											>
												<SelectTrigger>
													<SelectValue placeholder="Primary" />
												</SelectTrigger>
												<SelectContent>
													<SelectItem value="primary">Primary</SelectItem>
													<SelectItem value="replica">Replica</SelectItem>
												</SelectContent>
											</Select>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
							{type === "libsql" && sqldNode === "replica" && (
								<FormField
									control={form.control}
									name="sqldPrimaryUrl"
									render={({ field }) => (
										<FormItem className="sm:col-span-2">
											<FormLabel>Primary URL</FormLabel>
											<FormControl>
												<Input
													placeholder="https://<host>:<port>"
													autoComplete="off"
													{...field}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
						</div>

						<Collapsible className="rounded-lg border border-border">
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Advanced
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									Credentials, image, description
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="grid gap-4 border-t border-border px-4 py-4 sm:grid-cols-2">
								{type !== "redis" && (
									<FormField
										control={form.control}
										name="databaseUser"
										render={({ field }) => (
											<FormItem>
												<FormLabel>User</FormLabel>
												<FormControl>
													<Input
														placeholder={databasesUserDefaultPlaceholder[type]}
														autoComplete="off"
														{...field}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								)}
								{(type === "mariadb" ||
									type === "mysql" ||
									type === "postgres") && (
									<FormField
										control={form.control}
										name="databaseName"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Database</FormLabel>
												<FormControl>
													<Input placeholder={type} {...field} />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								)}
								<FormField
									control={form.control}
									name="databasePassword"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Password</FormLabel>
											<FormControl>
												<Input
													type="password"
													placeholder="Generated"
													autoComplete="one-time-code"
													enablePasswordGenerator={true}
													{...field}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
								{(type === "mariadb" || type === "mysql") && (
									<FormField
										control={form.control}
										name="databaseRootPassword"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Root password</FormLabel>
												<FormControl>
													<Input
														type="password"
														placeholder="Generated"
														autoComplete="one-time-code"
														enablePasswordGenerator={true}
														{...field}
														value={field.value ?? ""}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								)}
								<FormField
									control={form.control}
									name="dockerImage"
									render={({ field }) => (
										<FormItem className="sm:col-span-2">
											<FormLabel>Docker image</FormLabel>
											<FormControl>
												<Input
													placeholder={dockerImageDefaultPlaceholder[type]}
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
									name="description"
									render={({ field }) => (
										<FormItem className="sm:col-span-2">
											<FormLabel>Description</FormLabel>
											<FormControl>
												<Textarea
													className="min-h-16"
													placeholder="Optional"
													{...field}
													value={field.value || ""}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
								{type === "mongo" && (
									<FormField
										control={form.control}
										name="replicaSets"
										render={({ field }) => (
											<FormItem className="flex flex-row items-center justify-between gap-3 space-y-0 sm:col-span-2">
												<FormLabel>Replica sets</FormLabel>
												<FormControl>
													<Switch
														checked={field.value}
														onCheckedChange={field.onChange}
													/>
												</FormControl>
											</FormItem>
										)}
									/>
								)}
								{type === "libsql" && (
									<FormField
										control={form.control}
										name="enableNamespaces"
										render={({ field }) => (
											<FormItem className="flex flex-row items-center justify-between gap-3 space-y-0 sm:col-span-2">
												<FormLabel>Namespaces</FormLabel>
												<FormControl>
													<Switch
														checked={field.value ?? false}
														onCheckedChange={field.onChange}
													/>
												</FormControl>
											</FormItem>
										)}
									/>
								)}
							</CollapsibleContent>
						</Collapsible>

						{activeMutation[type].isError && (
							<p className="app-error">
								{activeMutation[type].error?.message}
								<BillingLink message={activeMutation[type].error?.message} />
							</p>
						)}
					</form>

					<DialogFooter>
						<Button
							isLoading={form.formState.isSubmitting}
							form="hook-form"
							type="submit"
						>
							<Plus />
							Create
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
