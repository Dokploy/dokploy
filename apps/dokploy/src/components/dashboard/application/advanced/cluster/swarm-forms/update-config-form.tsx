import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Eraser, Save } from "lucide-react";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";

export const updateConfigFormSchema = z.object({
	Parallelism: z.coerce.number().optional(),
	Delay: z.coerce.number().optional(),
	FailureAction: z.string().optional(),
	Monitor: z.coerce.number().optional(),
	MaxFailureRatio: z.coerce.number().optional(),
	Order: z.string().optional(),
});

interface UpdateConfigFormProps {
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

export const UpdateConfigForm = ({ id, type }: UpdateConfigFormProps) => {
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
		resolver: zodResolver(updateConfigFormSchema),
		defaultValues: {
			Parallelism: undefined,
			Delay: undefined,
			FailureAction: undefined,
			Monitor: undefined,
			MaxFailureRatio: undefined,
			Order: undefined,
		},
	});

	useEffect(() => {
		if (data?.updateConfigSwarm) {
			const config = data.updateConfigSwarm;
			form.reset({
				Parallelism: config.Parallelism,
				Delay:
					typeof config.Delay === "number" ? config.Delay / 1e9 : undefined,
				FailureAction: config.FailureAction,
				Monitor:
					typeof config.Monitor === "number" ? config.Monitor / 1e9 : undefined,
				MaxFailureRatio: config.MaxFailureRatio,
				Order: config.Order,
			});
		}
	}, [data, form]);

	const onSubmit = async (formData: z.infer<typeof updateConfigFormSchema>) => {
		setIsLoading(true);
		try {
			const hasAnyValue = Object.values(formData).some(
				(value) => value !== undefined && value !== null && value !== "",
			);

			await mutateAsync({
				applicationId: id || "",
				postgresId: id || "",
				redisId: id || "",
				mysqlId: id || "",
				mariadbId: id || "",
				mongoId: id || "",
				libsqlId: id || "",
				updateConfigSwarm: (hasAnyValue
					? {
							...formData,
							Delay:
								formData.Delay === undefined
									? undefined
									: Math.round(formData.Delay * 1e9),
							Monitor:
								formData.Monitor === undefined
									? undefined
									: Math.round(formData.Monitor * 1e9),
						}
					: null) as any,
			});

			toast.success("Update config updated");
			refetch();
		} catch {
			toast.error("Couldn't update update config");
		} finally {
			setIsLoading(false);
		}
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
				<div className="grid gap-4 sm:grid-cols-2">
					<FormField
						control={form.control}
						name="Parallelism"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Parallelism</FormLabel>
								<FormControl>
									<Input
										type="number"
										placeholder="1"
										{...field}
										value={field.value ?? ""}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>

					<FormField
						control={form.control}
						name="MaxFailureRatio"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Max failure ratio</FormLabel>
								<FormControl>
									<Input
										type="number"
										step="0.01"
										placeholder="0.1"
										{...field}
										value={field.value ?? ""}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>

					<FormField
						control={form.control}
						name="Delay"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Delay</FormLabel>
								<div className="relative">
									<FormControl>
										<Input
											type="number"
											step="any"
											placeholder="10"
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

					<FormField
						control={form.control}
						name="Monitor"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Monitor</FormLabel>
								<div className="relative">
									<FormControl>
										<Input
											type="number"
											step="any"
											placeholder="5"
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

					<FormField
						control={form.control}
						name="FailureAction"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Failure action</FormLabel>
								<Select onValueChange={field.onChange} value={field.value}>
									<FormControl>
										<SelectTrigger>
											<SelectValue placeholder="Docker default" />
										</SelectTrigger>
									</FormControl>
									<SelectContent>
										<SelectItem value="pause">Pause</SelectItem>
										<SelectItem value="continue">Continue</SelectItem>
										<SelectItem value="rollback">Rollback</SelectItem>
									</SelectContent>
								</Select>
								<FormMessage />
							</FormItem>
						)}
					/>

					<FormField
						control={form.control}
						name="Order"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Order</FormLabel>
								<Select onValueChange={field.onChange} value={field.value}>
									<FormControl>
										<SelectTrigger>
											<SelectValue placeholder="Docker default" />
										</SelectTrigger>
									</FormControl>
									<SelectContent>
										<SelectItem value="stop-first">Stop first</SelectItem>
										<SelectItem value="start-first">Start first</SelectItem>
									</SelectContent>
								</Select>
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
								Parallelism: undefined,
								Delay: undefined,
								FailureAction: undefined,
								Monitor: undefined,
								MaxFailureRatio: undefined,
								Order: undefined,
							});
						}}
					>
						<Eraser />
						Clear
					</Button>
					<Button type="submit" isLoading={isLoading}>
						<Save />
						Save
					</Button>
				</div>
			</form>
		</Form>
	);
};
