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

export const restartPolicyFormSchema = z.object({
	Condition: z.string().optional(),
	Delay: z.coerce.number().optional(),
	MaxAttempts: z.coerce.number().optional(),
	Window: z.coerce.number().optional(),
});

interface RestartPolicyFormProps {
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

export const RestartPolicyForm = ({ id, type }: RestartPolicyFormProps) => {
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
		resolver: zodResolver(restartPolicyFormSchema),
		defaultValues: {
			Condition: undefined,
			Delay: undefined,
			MaxAttempts: undefined,
			Window: undefined,
		},
	});

	useEffect(() => {
		if (data?.restartPolicySwarm) {
			const policy = data.restartPolicySwarm;
			form.reset({
				Condition: policy.Condition,
				Delay:
					typeof policy.Delay === "number" ? policy.Delay / 1e9 : undefined,
				MaxAttempts: policy.MaxAttempts,
				Window:
					typeof policy.Window === "number" ? policy.Window / 1e9 : undefined,
			});
		}
	}, [data, form]);

	const onSubmit = async (
		formData: z.infer<typeof restartPolicyFormSchema>,
	) => {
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
				restartPolicySwarm: hasAnyValue
					? {
							...formData,
							Delay:
								formData.Delay === undefined
									? undefined
									: Math.round(formData.Delay * 1e9),
							Window:
								formData.Window === undefined
									? undefined
									: Math.round(formData.Window * 1e9),
						}
					: null,
			});

			toast.success("Restart policy updated");
			refetch();
		} catch {
			toast.error("Couldn't update restart policy");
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
						name="Condition"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Condition</FormLabel>
								<Select onValueChange={field.onChange} value={field.value}>
									<FormControl>
										<SelectTrigger>
											<SelectValue placeholder="Docker default" />
										</SelectTrigger>
									</FormControl>
									<SelectContent>
										<SelectItem value="none">None</SelectItem>
										<SelectItem value="on-failure">On failure</SelectItem>
										<SelectItem value="any">Any</SelectItem>
									</SelectContent>
								</Select>
								<FormMessage />
							</FormItem>
						)}
					/>

					<FormField
						control={form.control}
						name="MaxAttempts"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Max attempts</FormLabel>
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
						name="Window"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Window</FormLabel>
								<div className="relative">
									<FormControl>
										<Input
											type="number"
											step="any"
											placeholder="120"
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
				</div>

				<div className="flex justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						onClick={() => {
							form.reset({
								Condition: undefined,
								Delay: undefined,
								MaxAttempts: undefined,
								Window: undefined,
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
