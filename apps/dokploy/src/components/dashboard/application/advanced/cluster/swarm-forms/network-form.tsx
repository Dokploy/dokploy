import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Eraser, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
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

const driverOptEntrySchema = z.object({
	key: z.string(),
	value: z.string(),
});

export const networkFormSchema = z.object({
	networks: z
		.array(
			z.object({
				Target: z.string().optional(),
				Aliases: z.string().optional(),
				DriverOptsEntries: z.array(driverOptEntrySchema).optional(),
			}),
		)
		.optional(),
});

interface NetworkFormProps {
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

export const NetworkForm = ({ id, type }: NetworkFormProps) => {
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

	const form = useForm<z.infer<typeof networkFormSchema>>({
		resolver: zodResolver(networkFormSchema),
		defaultValues: {
			networks: [],
		},
	});

	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "networks",
	});

	useEffect(() => {
		if (data?.networkSwarm && Array.isArray(data.networkSwarm)) {
			const networkEntries = data.networkSwarm.map((network) => ({
				Target: network.Target || "",
				Aliases: network.Aliases?.join(", ") || "",
				DriverOptsEntries: network.DriverOpts
					? Object.entries(network.DriverOpts).map(([key, value]) => ({
							key,
							value: value ?? "",
						}))
					: [],
			}));
			form.reset({ networks: networkEntries });
		}
	}, [data, form]);

	const onSubmit = async (formData: z.infer<typeof networkFormSchema>) => {
		setIsLoading(true);
		try {
			const networksArray =
				formData.networks
					?.filter((network) => network.Target)
					.map((network) => {
						const entries = (network.DriverOptsEntries ?? []).filter(
							(e) => e.key.trim() !== "",
						);
						const driverOpts =
							entries.length > 0
								? Object.fromEntries(
										entries.map((e) => [e.key.trim(), e.value]),
									)
								: undefined;
						return {
							Target: network.Target,
							Aliases: network.Aliases
								? network.Aliases.split(",").map((alias) => alias.trim())
								: undefined,
							DriverOpts: driverOpts,
						};
					}) || [];

			const networksToSend = networksArray.length > 0 ? networksArray : null;

			await mutateAsync({
				applicationId: id || "",
				postgresId: id || "",
				redisId: id || "",
				mysqlId: id || "",
				mariadbId: id || "",
				mongoId: id || "",
				libsqlId: id || "",
				networkSwarm: networksToSend,
			});

			toast.success("Network updated");
			refetch();
		} catch {
			toast.error("Couldn't update network");
		} finally {
			setIsLoading(false);
		}
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
				<div className="space-y-2">
					<div className="flex items-center justify-between gap-2">
						<Label>Networks</Label>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							className="text-muted-foreground"
							onClick={() =>
								append({
									Target: "",
									Aliases: "",
									DriverOptsEntries: [],
								})
							}
						>
							<Plus />
							Add network
						</Button>
					</div>
					{fields.length === 0 && (
						<p className="text-xs text-muted-foreground">No extra networks.</p>
					)}
					{fields.map((field, index) => (
						<div
							key={field.id}
							className="space-y-3 rounded-lg border border-border bg-card p-3"
						>
							<div className="flex items-start gap-2">
								<div className="grid flex-1 gap-3 sm:grid-cols-2">
									<FormField
										control={form.control}
										name={`networks.${index}.Target`}
										render={({ field }) => (
											<FormItem>
												<FormLabel>Network</FormLabel>
												<FormControl>
													<Input {...field} placeholder="my-network" />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
									<FormField
										control={form.control}
										name={`networks.${index}.Aliases`}
										render={({ field }) => (
											<FormItem>
												<FormLabel>Aliases</FormLabel>
												<FormControl>
													<Input {...field} placeholder="api, api-internal" />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								</div>
								<Button
									type="button"
									variant="ghost"
									size="icon-sm"
									className="mt-7 text-muted-foreground hover:text-destructive"
									aria-label="Remove network"
									onClick={() => remove(index)}
								>
									<Trash2 className="size-4" />
								</Button>
							</div>
							<div className="space-y-2">
								<div className="flex items-center justify-between gap-2">
									<Label className="text-xs text-muted-foreground">
										Driver options
									</Label>
									<Button
										type="button"
										variant="ghost"
										size="xs"
										className="text-muted-foreground"
										onClick={() => {
											const entries =
												form.getValues(`networks.${index}.DriverOptsEntries`) ??
												[];
											form.setValue(`networks.${index}.DriverOptsEntries`, [
												...entries,
												{ key: "", value: "" },
											]);
										}}
									>
										<Plus />
										Add option
									</Button>
								</div>
								{(form.watch(`networks.${index}.DriverOptsEntries`) ?? []).map(
									(_, optIndex) => (
										<div key={optIndex} className="flex items-start gap-2">
											<FormField
												control={form.control}
												name={`networks.${index}.DriverOptsEntries.${optIndex}.key`}
												render={({ field }) => (
													<FormItem className="flex-1">
														<FormControl>
															<Input
																{...field}
																placeholder="com.docker.network.driver.mtu"
															/>
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<FormField
												control={form.control}
												name={`networks.${index}.DriverOptsEntries.${optIndex}.value`}
												render={({ field }) => (
													<FormItem className="flex-1">
														<FormControl>
															<Input {...field} placeholder="1500" />
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground hover:text-destructive"
												aria-label="Remove option"
												onClick={() => {
													const entries =
														form.getValues(
															`networks.${index}.DriverOptsEntries`,
														) ?? [];
													form.setValue(
														`networks.${index}.DriverOptsEntries`,
														entries.filter((_, i) => i !== optIndex),
													);
												}}
											>
												<Trash2 className="size-4" />
											</Button>
										</div>
									),
								)}
							</div>
						</div>
					))}
				</div>

				<div className="flex justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						onClick={() => {
							form.reset({ networks: [] });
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
