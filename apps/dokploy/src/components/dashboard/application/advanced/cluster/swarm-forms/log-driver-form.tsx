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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";

const LOG_DRIVERS = [
	"json-file",
	"local",
	"none",
	"syslog",
	"journald",
	"gelf",
	"fluentd",
	"awslogs",
	"splunk",
];

export const logDriverFormSchema = z.object({
	Name: z.string().optional(),
	Options: z
		.array(
			z.object({
				key: z.string(),
				value: z.string(),
			}),
		)
		.optional(),
});

interface LogDriverFormProps {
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

export const LogDriverForm = ({ id, type }: LogDriverFormProps) => {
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
		resolver: zodResolver(logDriverFormSchema),
		defaultValues: {
			Name: undefined,
			Options: [],
		},
	});

	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "Options",
	});

	useEffect(() => {
		if (data?.logDriverSwarm) {
			const ld = data.logDriverSwarm;
			form.reset({
				Name: ld.Name,
				Options: Object.entries(ld.Options ?? {}).map(([key, value]) => ({
					key,
					value,
				})),
			});
		}
	}, [data, form]);

	const onSubmit = async (formData: z.infer<typeof logDriverFormSchema>) => {
		setIsLoading(true);
		try {
			const options =
				formData.Options?.reduce(
					(acc, { key, value }) => {
						if (key && value) {
							acc[key] = value;
						}
						return acc;
					},
					{} as Record<string, string>,
				) ?? {};

			const logDriverSwarm = formData.Name
				? {
						Name: formData.Name,
						...(Object.keys(options).length > 0 && { Options: options }),
					}
				: null;

			await mutateAsync({
				applicationId: id || "",
				postgresId: id || "",
				redisId: id || "",
				mysqlId: id || "",
				mariadbId: id || "",
				mongoId: id || "",
				libsqlId: id || "",
				logDriverSwarm,
			});

			toast.success("Log driver updated");
			refetch();
		} catch (error) {
			toast.error("Couldn't update log driver", {
				description: error instanceof Error ? error.message : undefined,
			});
		} finally {
			setIsLoading(false);
		}
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
				<FormField
					control={form.control}
					name="Name"
					render={({ field }) => (
						<FormItem className="sm:max-w-[calc(50%-0.5rem)]">
							<FormLabel>Driver</FormLabel>
							<Select onValueChange={field.onChange} value={field.value}>
								<FormControl>
									<SelectTrigger>
										<SelectValue placeholder="Docker default" />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									{LOG_DRIVERS.map((driver) => (
										<SelectItem key={driver} value={driver}>
											{driver}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<FormMessage />
						</FormItem>
					)}
				/>

				<div className="space-y-2">
					<div className="flex items-center justify-between gap-2">
						<div className="space-y-0.5">
							<Label>Options</Label>
							<p className="text-xs text-muted-foreground">
								e.g. max-size=10m and max-file=3 to rotate logs.
							</p>
						</div>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							className="text-muted-foreground"
							onClick={() => append({ key: "", value: "" })}
						>
							<Plus />
							Add option
						</Button>
					</div>
					{fields.map((field, index) => (
						<div key={field.id} className="flex items-start gap-2">
							<FormField
								control={form.control}
								name={`Options.${index}.key`}
								render={({ field }) => (
									<FormItem className="flex-1">
										<FormControl>
											<Input {...field} placeholder="max-size" />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name={`Options.${index}.value`}
								render={({ field }) => (
									<FormItem className="flex-1">
										<FormControl>
											<Input {...field} placeholder="10m" />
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
								onClick={() => remove(index)}
							>
								<Trash2 className="size-4" />
							</Button>
						</div>
					))}
				</div>

				<div className="flex justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						onClick={() => {
							form.reset({ Name: undefined, Options: [] });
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
