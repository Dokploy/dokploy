import { normalizeSwarmHealthCheck } from "@dokploy/server/utils/docker/health-check";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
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
import { api } from "~/utils/api";

const optionalNumber = z
	.union([z.string(), z.number()])
	.transform((val) => (val === "" ? undefined : Number(val)))
	.optional();

export const healthCheckFormSchema = z.object({
	Test: z.array(z.string()).optional(),
	Interval: optionalNumber,
	Timeout: optionalNumber,
	StartPeriod: optionalNumber,
	StartInterval: optionalNumber,
	Retries: optionalNumber,
});

const durationFields = [
	{ name: "Interval", label: "Interval", placeholder: "30" },
	{ name: "Timeout", label: "Timeout", placeholder: "10" },
	{ name: "StartPeriod", label: "Start period", placeholder: "15" },
	{ name: "StartInterval", label: "Start interval", placeholder: "5" },
] as const;

interface HealthCheckFormProps {
	id: string;
	type:
		| "postgres"
		| "mariadb"
		| "mongo"
		| "mysql"
		| "redis"
		| "application"
		| "libsql";
}

export const HealthCheckForm = ({ id, type }: HealthCheckFormProps) => {
	const [isLoading, setIsLoading] = useState(false);

	const queryMap = {
		postgres: () =>
			api.postgres.one.useQuery({ postgresId: id }, { enabled: !!id }),
		redis: () => api.redis.one.useQuery({ redisId: id }, { enabled: !!id }),
		mysql: () => api.mysql.one.useQuery({ mysqlId: id }, { enabled: !!id }),
		mariadb: () =>
			api.mariadb.one.useQuery({ mariadbId: id }, { enabled: !!id }),
		application: () =>
			api.application.one.useQuery({ applicationId: id }, { enabled: !!id }),
		mongo: () => api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id }),
		libsql: () => api.libsql.one.useQuery({ libsqlId: id }, { enabled: !!id }),
	};
	const { data, refetch } = queryMap[type]
		? queryMap[type]()
		: api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id });

	const mutationMap = {
		postgres: () => api.postgres.update.useMutation(),
		redis: () => api.redis.update.useMutation(),
		mysql: () => api.mysql.update.useMutation(),
		mariadb: () => api.mariadb.update.useMutation(),
		application: () => api.application.update.useMutation(),
		mongo: () => api.mongo.update.useMutation(),
		libsql: () => api.libsql.update.useMutation(),
	};

	const { mutateAsync } = mutationMap[type]
		? mutationMap[type]()
		: api.mongo.update.useMutation();

	const form = useForm<any>({
		resolver: zodResolver(healthCheckFormSchema),
		defaultValues: {
			Test: [],
			Interval: undefined,
			Timeout: undefined,
			StartPeriod: undefined,
			StartInterval: undefined,
			Retries: undefined,
		},
	});

	const testCommands = form.watch("Test") || [];

	useEffect(() => {
		if (data?.healthCheckSwarm) {
			const hc = data.healthCheckSwarm;
			form.reset({
				Test: hc.Test || [],
				Interval: typeof hc.Interval === "number" ? hc.Interval / 1e9 : "",
				Timeout: typeof hc.Timeout === "number" ? hc.Timeout / 1e9 : "",
				StartPeriod:
					typeof hc.StartPeriod === "number" ? hc.StartPeriod / 1e9 : "",
				StartInterval:
					typeof hc.StartInterval === "number" ? hc.StartInterval / 1e9 : "",
				Retries: hc.Retries,
			});
		}
	}, [data, form]);

	const onSubmit = async (formData: z.infer<typeof healthCheckFormSchema>) => {
		setIsLoading(true);
		try {
			const normalizedHealthCheck = normalizeSwarmHealthCheck({
				...formData,
				Interval:
					formData.Interval === undefined
						? undefined
						: Math.round(formData.Interval * 1e9),
				Timeout:
					formData.Timeout === undefined
						? undefined
						: Math.round(formData.Timeout * 1e9),
				StartPeriod:
					formData.StartPeriod === undefined
						? undefined
						: Math.round(formData.StartPeriod * 1e9),
				StartInterval:
					formData.StartInterval === undefined
						? undefined
						: Math.round(formData.StartInterval * 1e9),
			});

			await mutateAsync({
				applicationId: id || "",
				postgresId: id || "",
				redisId: id || "",
				mysqlId: id || "",
				mariadbId: id || "",
				mongoId: id || "",
				libsqlId: id || "",
				healthCheckSwarm: normalizedHealthCheck ?? null,
			});

			toast.success("Health check updated");
			refetch();
		} catch (error) {
			toast.error("Couldn't update health check", {
				description: error instanceof Error ? error.message : undefined,
			});
		} finally {
			setIsLoading(false);
		}
	};

	const updateTestCommand = (index: number, value: string) => {
		const newCommands = [...testCommands];
		newCommands[index] = value;
		form.setValue("Test", newCommands);
	};

	const removeTestCommand = (index: number) => {
		form.setValue(
			"Test",
			testCommands.filter((_: string, i: number) => i !== index),
		);
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
				<div className="space-y-2">
					<div className="flex items-center justify-between gap-2">
						<div className="space-y-0.5">
							<Label>Test</Label>
							<p className="text-xs text-muted-foreground">
								One argument per row, a JSON array or a shell command.
							</p>
						</div>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							className="text-muted-foreground"
							onClick={() => form.setValue("Test", [...testCommands, ""])}
						>
							<Plus />
							Add argument
						</Button>
					</div>
					{testCommands.map((cmd: string, index: number) => (
						<div key={index} className="flex items-center gap-2">
							<Input
								value={cmd}
								onChange={(e) => updateTestCommand(index, e.target.value)}
								placeholder={
									index === 0
										? "CMD-SHELL"
										: "curl -f http://localhost:3000/health"
								}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								className="text-muted-foreground hover:text-destructive"
								aria-label="Remove argument"
								onClick={() => removeTestCommand(index)}
							>
								<Trash2 className="size-4" />
							</Button>
						</div>
					))}
				</div>

				<div className="grid gap-4 sm:grid-cols-2">
					{durationFields.map((duration) => (
						<FormField
							key={duration.name}
							control={form.control}
							name={duration.name}
							render={({ field }) => (
								<FormItem>
									<FormLabel>{duration.label}</FormLabel>
									<div className="relative">
										<FormControl>
											<Input
												type="number"
												step="any"
												placeholder={duration.placeholder}
												className="pr-8"
												{...field}
												value={field.value ?? ""}
											/>
										</FormControl>
										<span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
											s
										</span>
									</div>
									<FormMessage />
								</FormItem>
							)}
						/>
					))}

					<FormField
						control={form.control}
						name="Retries"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Retries</FormLabel>
								<FormControl>
									<Input
										type="number"
										placeholder="3"
										{...field}
										value={field.value ?? ""}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>

				<div className="flex justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						onClick={() => {
							form.reset({
								Test: [],
								Interval: undefined,
								Timeout: undefined,
								StartPeriod: undefined,
								StartInterval: undefined,
								Retries: undefined,
							});
						}}
					>
						Clear
					</Button>
					<Button type="submit" isLoading={isLoading}>
						Save
					</Button>
				</div>
			</form>
		</Form>
	);
};
