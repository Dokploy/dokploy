import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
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
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";

interface ModeFormProps {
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

export const ModeForm = ({ id, type }: ModeFormProps) => {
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
		defaultValues: {
			type: undefined,
			Replicas: undefined,
			MaxConcurrent: undefined,
			TotalCompletions: undefined,
		},
	});

	const modeType = form.watch("type");

	useEffect(() => {
		if (data?.modeSwarm) {
			const mode = data.modeSwarm;
			if (mode.Replicated) {
				form.reset({
					type: "Replicated",
					Replicas: mode.Replicated.Replicas,
				});
			} else if (mode.Global) {
				form.reset({
					type: "Global",
					Replicas: undefined,
				});
			} else if (mode.ReplicatedJob) {
				form.reset({
					type: "ReplicatedJob",
					MaxConcurrent: mode.ReplicatedJob.MaxConcurrent,
					TotalCompletions: mode.ReplicatedJob.TotalCompletions,
				});
			} else if (mode.GlobalJob) {
				form.reset({ type: "GlobalJob" });
			}
		}
	}, [data, form]);

	const onSubmit = async (formData: any) => {
		setIsLoading(true);
		try {
			if (!formData.type) {
				await mutateAsync({
					applicationId: id || "",
					postgresId: id || "",
					redisId: id || "",
					mysqlId: id || "",
					mariadbId: id || "",
					mongoId: id || "",
					libsqlId: id || "",
					modeSwarm: null,
				});
				toast.success("Mode updated");
				refetch();
				setIsLoading(false);
				return;
			}

			const toNumber = (value: unknown) =>
				value !== undefined && value !== "" ? Number(value) : undefined;

			const counts = [formData.TotalCompletions, formData.MaxConcurrent]
				.map(toNumber)
				.filter((value) => value !== undefined);
			if (
				formData.type === "ReplicatedJob" &&
				counts.some((value) => !Number.isInteger(value) || value < 0)
			) {
				toast.error("Job counts must be whole numbers of 0 or more");
				return;
			}

			const modeData =
				formData.type === "Replicated"
					? { Replicated: { Replicas: toNumber(formData.Replicas) } }
					: formData.type === "ReplicatedJob"
						? {
								ReplicatedJob: {
									MaxConcurrent: toNumber(formData.MaxConcurrent),
									TotalCompletions: toNumber(formData.TotalCompletions),
								},
							}
						: formData.type === "GlobalJob"
							? { GlobalJob: {} }
							: { Global: {} };

			await mutateAsync({
				applicationId: id || "",
				postgresId: id || "",
				redisId: id || "",
				mysqlId: id || "",
				mariadbId: id || "",
				mongoId: id || "",
				libsqlId: id || "",
				modeSwarm: modeData,
			});

			toast.success("Mode updated");
			refetch();
		} catch {
			toast.error("Couldn't update mode");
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
						name="type"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Mode</FormLabel>
								<Select onValueChange={field.onChange} value={field.value}>
									<FormControl>
										<SelectTrigger>
											<SelectValue placeholder="Docker default" />
										</SelectTrigger>
									</FormControl>
									<SelectContent>
										<SelectItem value="Replicated">Replicated</SelectItem>
										<SelectItem value="Global">Global</SelectItem>
										{type === "application" && (
											<>
												<SelectItem value="ReplicatedJob">
													Replicated Job
												</SelectItem>
												<SelectItem value="GlobalJob">Global Job</SelectItem>
											</>
										)}
									</SelectContent>
								</Select>
								{(modeType === "ReplicatedJob" || modeType === "GlobalJob") && (
									<FormDescription>
										Runs to completion once per deploy and is not restarted
										after a successful exit. Use it for migrations and seed
										scripts.
									</FormDescription>
								)}
								<FormMessage />
							</FormItem>
						)}
					/>

					{modeType === "Replicated" && (
						<FormField
							control={form.control}
							name="Replicas"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Replicas</FormLabel>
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
					)}

					{modeType === "ReplicatedJob" && (
						<>
							<FormField
								control={form.control}
								name="TotalCompletions"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Total Completions</FormLabel>
										<FormControl>
											<Input
												type="number"
												min={0}
												step={1}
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
								name="MaxConcurrent"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Max Concurrent</FormLabel>
										<FormControl>
											<Input
												type="number"
												min={0}
												step={1}
												placeholder="1"
												{...field}
												value={field.value ?? ""}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</>
					)}
				</div>

				<div className="flex justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						onClick={() => {
							form.reset({
								type: undefined,
								Replicas: undefined,
								MaxConcurrent: undefined,
								TotalCompletions: undefined,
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
