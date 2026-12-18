import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, Minus, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const MB = 1024 * 1024;
const NANO_CPU = 1_000_000_000;

// Swarm stores bytes and nano CPUs; people think in MB and CPUs.
const UnitInput = ({
	value,
	onChange,
	unit,
	factor,
	step,
	placeholder,
}: {
	value?: string;
	onChange: (value: string) => void;
	unit: string;
	factor: number;
	step: number;
	placeholder: string;
}) => {
	const current = value ? Number(value) / factor : 0;
	const set = (next: number) =>
		onChange(next <= 0 ? "" : String(Math.round(next * factor)));
	return (
		<div className="flex h-9 items-center rounded-md border border-input bg-card pr-1 focus-within:border-muted-foreground/30">
			<input
				type="number"
				min={0}
				step={step}
				value={value ? current : ""}
				placeholder={placeholder}
				onChange={(e) =>
					e.target.value === "" ? onChange("") : set(Number(e.target.value))
				}
				className="h-full min-w-0 flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground/70 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
			/>
			<span className="pr-1.5 text-xs text-muted-foreground">{unit}</span>
			<button
				type="button"
				aria-label={`Decrease by ${step} ${unit}`}
				disabled={current <= 0}
				onClick={() => set(current - step)}
				className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
			>
				<Minus className="size-3.5" />
			</button>
			<button
				type="button"
				aria-label={`Increase by ${step} ${unit}`}
				onClick={() => set(current + step)}
				className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
			>
				<Plus className="size-3.5" />
			</button>
		</div>
	);
};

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

	const form = useForm({
		defaultValues: {
			cpuLimit: "",
			cpuReservation: "",
			memoryLimit: "",
			memoryReservation: "",
			shmSize: "",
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
			ulimitsSwarm:
				formData.ulimitsSwarm && formData.ulimitsSwarm.length > 0
					? formData.ulimitsSwarm
					: null,
		})
			.then(async () => {
				toast.success("Resources Updated");
				await refetch();
			})
			.catch(() => {
				toast.error("Error updating the resources");
			});
	};

	return (
		<Card className="bg-background">
			<CardHeader>
				<CardTitle>Resources</CardTitle>
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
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
												placeholder="No limit"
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
												placeholder="None"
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
												placeholder="No limit"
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
												placeholder="None"
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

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
								<Save />
								Save
							</Button>
						</div>
					</form>
				</Form>
			</CardContent>
		</Card>
	);
};
