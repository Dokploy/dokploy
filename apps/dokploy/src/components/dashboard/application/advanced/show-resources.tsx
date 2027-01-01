import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import {
	ResourceProfileNotice,
	useResourceProfile,
} from "~/components/proprietary/resource-limits/resource-profile-notice";
import {
	formatCpu,
	formatMemory,
} from "~/components/proprietary/resource-limits/units";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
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
import { MB, NANO_CPU, UnitInput } from "~/components/ui/unit-input";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const ulimitSchema = z.object({
	Name: z.string().min(1, "Name is required"),
	Soft: z.coerce.number().int().min(-1, "Must be >= -1"),
	Hard: z.coerce.number().int().min(-1, "Must be >= -1"),
});

const addResourcesSchema = z.object({
	memoryReservation: z.string().optional(),
	cpuLimit: z.string().optional(),
	memoryLimit: z.string().optional(),
	cpuReservation: z.string().optional(),
	shmSize: z
		.string()
		.refine(
			(value) =>
				value === "" ||
				(/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))),
			"SHM size must be a positive integer in bytes",
		)
		.optional(),
	gpuCount: z
		.number()
		.int("Must be a whole number")
		.min(0, "Must be 0 or more")
		.max(64, "Too many GPUs"),
	ulimitsSwarm: z.array(ulimitSchema).optional(),
});

const ULIMIT_PRESETS = [
	{ value: "nofile", label: "nofile (Open Files)" },
	{ value: "nproc", label: "nproc (Processes)" },
	{ value: "memlock", label: "memlock (Locked Memory)" },
	{ value: "stack", label: "stack (Stack Size)" },
	{ value: "core", label: "core (Core File Size)" },
	{ value: "cpu", label: "cpu (CPU Time)" },
	{ value: "data", label: "data (Data Segment)" },
	{ value: "fsize", label: "fsize (File Size)" },
	{ value: "locks", label: "locks (File Locks)" },
	{ value: "msgqueue", label: "msgqueue (Message Queues)" },
	{ value: "nice", label: "nice (Nice Priority)" },
	{ value: "rtprio", label: "rtprio (Real-time Priority)" },
	{ value: "sigpending", label: "sigpending (Pending Signals)" },
];

export type ServiceType =
	| "application"
	| "libsql"
	| "mariadb"
	| "mongo"
	| "mysql"
	| "postgres"
	| "redis";

interface Props {
	id: string;
	type: ServiceType | "application";
}

type AddResources = z.infer<typeof addResourcesSchema>;

export const ShowResources = ({ id, type }: Props) => {
	const queryMap = {
		application: () =>
			api.application.one.useQuery({ applicationId: id }, { enabled: !!id }),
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

	const mutationMap = {
		application: () => api.application.update.useMutation(),
		libsql: () => api.libsql.update.useMutation(),
		mariadb: () => api.mariadb.update.useMutation(),
		mongo: () => api.mongo.update.useMutation(),
		mysql: () => api.mysql.update.useMutation(),
		postgres: () => api.postgres.update.useMutation(),
		redis: () => api.redis.update.useMutation(),
	};

	const { mutateAsync, isPending } = mutationMap[type]
		? mutationMap[type]()
		: api.mongo.update.useMutation();

	const { data: profile } = useResourceProfile(id, type);
	const gpuCount = data && "gpuCount" in data ? (data.gpuCount ?? 0) : 0;
	const gpuAssignments = api.application.gpuAssignments.useQuery(
		{ applicationId: id },
		{
			enabled: type === "application" && !!id && gpuCount > 0,
			refetchInterval: 10_000,
		},
	);
	const locked = !!profile?.resourceLimitsOverride && !profile.canOverride;
	const profilePlaceholder = (
		field: "memoryLimit" | "memoryReservation" | "cpuLimit" | "cpuReservation",
		fallback: string,
	) => {
		const value = profile?.limits?.[field];
		if (!value) return fallback;
		const formatted = field.startsWith("memory")
			? formatMemory(value)
			: formatCpu(value);
		return `Profile: ${formatted}`;
	};

	const form = useForm({
		defaultValues: {
			cpuLimit: "",
			cpuReservation: "",
			memoryLimit: "",
			memoryReservation: "",
			shmSize: "",
			gpuCount: 0,
			ulimitsSwarm: [],
		},
		resolver: zodResolver(addResourcesSchema),
	});

	const [advanced, setAdvanced] = useState(false);
	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "ulimitsSwarm",
	});

	useEffect(() => {
		if (data) {
			form.reset({
				cpuLimit: data?.cpuLimit || undefined,
				cpuReservation: data?.cpuReservation || undefined,
				memoryLimit: data?.memoryLimit || undefined,
				memoryReservation: data?.memoryReservation || undefined,
				shmSize: "shmSize" in data ? data.shmSize || undefined : undefined,
				gpuCount: "gpuCount" in data ? (data.gpuCount ?? 0) : 0,
				ulimitsSwarm: (data as any)?.ulimitsSwarm || [],
			});
		}
	}, [data, form, form.reset]);

	const onSubmit = async (formData: AddResources) => {
		await mutateAsync({
			applicationId: id || "",
			libsqlId: id || "",
			mariadbId: id || "",
			mongoId: id || "",
			mysqlId: id || "",
			postgresId: id || "",
			redisId: id || "",
			cpuLimit: formData.cpuLimit || null,
			cpuReservation: formData.cpuReservation || null,
			memoryLimit: formData.memoryLimit || null,
			memoryReservation: formData.memoryReservation || null,
			shmSize: formData.shmSize || null,
			...(type === "application" ? { gpuCount: formData.gpuCount ?? 0 } : {}),
			ulimitsSwarm:
				formData.ulimitsSwarm && formData.ulimitsSwarm.length > 0
					? formData.ulimitsSwarm
					: null,
		})
			.then(async () => {
				toast.success("Resources Updated");
				await refetch();
			})
			.catch((error) => {
				toast.error(error?.message || "Error updating the resources");
			});
	};

	return (
		<Card className="bg-background">
			<CardHeader>
				<CardTitle>Resources</CardTitle>
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
				<ResourceProfileNotice id={id} type={type} />
				<Form {...form}>
					<form
						id="hook-form-resources"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-5"
					>
						<div className="grid grid-cols-[64px_minmax(0,1fr)_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
							<span />
							<span className="app-label">Limit</span>
							<span className="app-label">Reservation</span>
							<span className="pt-2 text-sm">Memory</span>
							<FormField
								control={form.control}
								name="memoryLimit"
								render={({ field }) => (
									<FormItem>
										<FormControl>
											<UnitInput
												value={field.value}
												onChange={field.onChange}
												unit="MB"
												factor={MB}
												step={256}
												placeholder={profilePlaceholder(
													"memoryLimit",
													"e.g. 512",
												)}
												disabled={locked}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="memoryReservation"
								render={({ field }) => (
									<FormItem>
										<FormControl>
											<UnitInput
												value={field.value}
												onChange={field.onChange}
												unit="MB"
												factor={MB}
												step={256}
												placeholder={profilePlaceholder(
													"memoryReservation",
													"e.g. 256",
												)}
												disabled={locked}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<span className="pt-2 text-sm">CPU</span>
							<FormField
								control={form.control}
								name="cpuLimit"
								render={({ field }) => (
									<FormItem>
										<FormControl>
											<UnitInput
												value={field.value}
												onChange={field.onChange}
												unit="CPU"
												factor={NANO_CPU}
												step={0.25}
												placeholder={profilePlaceholder("cpuLimit", "e.g. 1")}
												disabled={locked}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="cpuReservation"
								render={({ field }) => (
									<FormItem>
										<FormControl>
											<UnitInput
												value={field.value}
												onChange={field.onChange}
												unit="CPU"
												factor={NANO_CPU}
												step={0.25}
												placeholder={profilePlaceholder(
													"cpuReservation",
													"e.g. 0.5",
												)}
												disabled={locked}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						{type === "application" ? (
							<>
								<FormField
									control={form.control}
									name="gpuCount"
									render={({ field }) => (
										<FormItem className="max-w-xs">
											<FormLabel>GPUs</FormLabel>
											<FormControl>
												<Input
													type="number"
													min={0}
													max={64}
													step={1}
													value={field.value ?? 0}
													onChange={(event) =>
														field.onChange(
															event.target.value === ""
																? 0
																: Number(event.target.value),
														)
													}
													disabled={locked}
												/>
											</FormControl>
											<p className="text-xs text-muted-foreground">
												Number of GPUs reserved for this service. Docker Swarm
												assigns the GPU UUIDs automatically. Enable GPU support
												in Server Settings first.
											</p>
											<FormMessage />
										</FormItem>
									)}
								/>
								{gpuCount > 0 ? (
									<div className="flex flex-col gap-3 rounded-lg border border-border px-4 py-3">
										<div className="flex items-start justify-between gap-3">
											<div className="flex flex-col gap-0.5">
												<span className="text-sm font-medium">
													Assigned GPUs
												</span>
												<span className="text-xs text-muted-foreground">
													Read from each replica's DOCKER_RESOURCE_GPU
													environment variable. Swarm selects GPU UUIDs at
													scheduling time.
												</span>
											</div>
											{gpuAssignments.isFetching ? (
												<Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" />
											) : null}
										</div>
										{gpuAssignments.isLoading ? (
											<div className="flex items-center gap-2 text-xs text-muted-foreground">
												<Loader2 className="size-3.5 animate-spin" />
												Loading replicas...
											</div>
										) : gpuAssignments.error ? (
											<span className="text-xs text-destructive">
												{gpuAssignments.error.message}
											</span>
										) : gpuAssignments.data ? (
											<>
												{gpuAssignments.data.error ? (
													<span className="text-xs text-destructive">
														{gpuAssignments.data.error}
													</span>
												) : null}
												{gpuAssignments.data.tasks.length === 0 ? (
													<span className="text-xs text-muted-foreground">
														No running replicas found. Deploy the application to
														see assigned GPUs.
													</span>
												) : (
													<div className="overflow-x-auto">
														<table className="w-full text-sm">
															<thead>
																<tr className="border-b border-border text-left text-xs text-muted-foreground">
																	<th className="py-1.5 pr-3 font-medium">
																		Replica
																	</th>
																	<th className="py-1.5 pr-3 font-medium">
																		Node
																	</th>
																	<th className="py-1.5 pr-3 font-medium">
																		State
																	</th>
																	<th className="py-1.5 font-medium">
																		GPU UUIDs
																	</th>
																</tr>
															</thead>
															<tbody>
																{gpuAssignments.data.tasks.map((task) => (
																	<tr
																		key={task.taskId}
																		className="border-b border-border align-top last:border-0"
																	>
																		<td className="py-2 pr-3 font-mono text-xs">
																			{task.slot !== null
																				? `#${task.slot}`
																				: task.taskId.slice(0, 12) || "unknown"}
																		</td>
																		<td className="py-2 pr-3 text-xs">
																			{task.node}
																		</td>
																		<td className="py-2 pr-3 text-xs">
																			{task.state}
																		</td>
																		<td className="py-2">
																			{task.error ? (
																				<span
																					className="text-xs text-destructive"
																					title={task.error}
																				>
																					Unavailable
																				</span>
																			) : task.gpuUuids.length > 0 ? (
																				<div className="flex flex-wrap gap-1">
																					{task.gpuUuids.map((uuid) => (
																						<code
																							key={uuid}
																							className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]"
																						>
																							{uuid}
																						</code>
																					))}
																				</div>
																			) : (
																				<span className="text-xs text-muted-foreground">
																					{task.state === "running"
																						? "UUID unavailable"
																						: "Pending"}
																				</span>
																			)}
																		</td>
																	</tr>
																))}
															</tbody>
														</table>
													</div>
												)}
												<span className="text-xs text-muted-foreground">
													For strict pinning to one physical GPU, place the
													workload on a dedicated single-GPU server.
												</span>
											</>
										) : null}
									</div>
								) : null}
							</>
						) : null}

						<button
							type="button"
							onClick={() => setAdvanced(!advanced)}
							className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
						>
							<ChevronRight
								className={cn(
									"size-3.5 transition-transform",
									advanced && "rotate-90",
								)}
							/>
							Shared memory & ulimits
						</button>

						{advanced && (
							<div className="flex flex-col gap-6 border-l border-border pl-4">
								<div className="grid grid-cols-[64px_minmax(0,1fr)] items-start gap-x-3">
									<span className="pt-2 text-sm">SHM</span>
									<FormField
										control={form.control}
										name="shmSize"
										render={({ field }) => (
											<FormItem>
												<FormControl>
													<UnitInput
														value={field.value}
														onChange={field.onChange}
														unit="MB"
														factor={MB}
														step={64}
														placeholder="64 (default)"
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								</div>
								<div className="space-y-4">
									<div className="flex items-center justify-between">
										<span className="text-sm">Ulimits</span>
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() =>
												append({ Name: "nofile", Soft: 65535, Hard: 65535 })
											}
										>
											<Plus className="h-4 w-4 mr-1" />
											Add Ulimit
										</Button>
									</div>

									{fields.length > 0 && (
										<div className="space-y-3">
											{fields.map((field, index) => (
												<div
													key={field.id}
													className="flex items-start gap-3 p-3 border rounded-lg bg-muted/30"
												>
													<FormField
														control={form.control}
														name={`ulimitsSwarm.${index}.Name`}
														render={({ field }) => (
															<FormItem className="flex-1">
																<FormLabel className="text-xs">Type</FormLabel>
																<Select
																	onValueChange={field.onChange}
																	value={field.value}
																>
																	<FormControl>
																		<SelectTrigger>
																			<SelectValue placeholder="Select ulimit" />
																		</SelectTrigger>
																	</FormControl>
																	<SelectContent>
																		{ULIMIT_PRESETS.map((preset) => (
																			<SelectItem
																				key={preset.value}
																				value={preset.value}
																			>
																				{preset.label}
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
														name={`ulimitsSwarm.${index}.Soft`}
														render={({ field }) => (
															<FormItem className="w-32">
																<FormLabel className="text-xs">
																	Soft Limit
																</FormLabel>
																<FormControl>
																	<Input
																		type="number"
																		min={-1}
																		placeholder="65535"
																		{...field}
																		value={
																			typeof field.value === "number"
																				? field.value
																				: ""
																		}
																		onChange={(e) =>
																			field.onChange(Number(e.target.value))
																		}
																	/>
																</FormControl>
																<FormMessage />
															</FormItem>
														)}
													/>
													<FormField
														control={form.control}
														name={`ulimitsSwarm.${index}.Hard`}
														render={({ field }) => (
															<FormItem className="w-32">
																<FormLabel className="text-xs">
																	Hard Limit
																</FormLabel>
																<FormControl>
																	<Input
																		type="number"
																		min={-1}
																		placeholder="65535"
																		{...field}
																		value={
																			typeof field.value === "number"
																				? field.value
																				: ""
																		}
																		onChange={(e) =>
																			field.onChange(Number(e.target.value))
																		}
																	/>
																</FormControl>
																<FormMessage />
															</FormItem>
														)}
													/>
													<Button
														type="button"
														variant="ghost"
														size="icon"
														className="mt-6 text-destructive hover:text-destructive"
														onClick={() => remove(index)}
													>
														<Trash2 className="h-4 w-4" />
													</Button>
												</div>
											))}
										</div>
									)}

									{fields.length === 0 && (
										<p className="text-sm text-muted-foreground">No ulimits.</p>
									)}
								</div>
							</div>
						)}

						<div className="flex w-full justify-end">
							<Button isLoading={isPending} type="submit" size="sm">
								Save
							</Button>
						</div>
					</form>
				</Form>
			</CardContent>
		</Card>
	);
};
