import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useSettingsForm } from "~/components/dashboard/project/settings-drafts";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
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
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { AddSwarmSettings } from "./modify-swarm-settings";

interface Props {
	id: string;
	type: "application" | "mariadb" | "mongo" | "mysql" | "postgres" | "redis";
}

const AddRedirectSchema = z.object({
	replicas: z.number().min(1, "Replicas must be at least 1"),
	registryId: z.string().optional(),
});

type AddCommand = z.infer<typeof AddRedirectSchema>;

export const ShowClusterSettings = ({ id, type }: Props) => {
	const queryMap = {
		application: () =>
			api.application.one.useQuery({ applicationId: id }, { enabled: !!id }),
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
	const { data: registries } = api.registry.all.useQuery();

	const mutationMap = {
		application: () => api.application.update.useMutation(),
		libsql: () => api.libsql.update.useMutation(),
		mariadb: () => api.mariadb.update.useMutation(),
		mongo: () => api.mongo.update.useMutation(),
		mysql: () => api.mysql.update.useMutation(),
		postgres: () => api.postgres.update.useMutation(),
		redis: () => api.redis.update.useMutation(),
	};

	const { mutateAsync } = mutationMap[type]
		? mutationMap[type]()
		: api.mongo.update.useMutation();

	const form = useForm<AddCommand>({
		defaultValues: {
			...(type === "application" && data && "registryId" in data
				? {
						registryId: data?.registryId || "",
					}
				: {}),
			replicas: data?.replicas || 1,
		},
		resolver: zodResolver(AddRedirectSchema),
	});

	const savedRegistryId =
		data && "registryId" in data ? data.registryId : undefined;

	const onSubmit = async (data: AddCommand) => {
		await mutateAsync({
			applicationId: id || "",
			mariadbId: id || "",
			mongoId: id || "",
			mysqlId: id || "",
			postgresId: id || "",
			redisId: id || "",
			...(type === "application"
				? {
						registryId:
							data?.registryId === "none" || !data?.registryId
								? null
								: data?.registryId,
					}
				: {}),
			replicas: data?.replicas,
		});
		await refetch();
	};

	useSettingsForm({
		label: "Replicas",
		form,
		saved: data && {
			...(type === "application"
				? { registryId: savedRegistryId || "none" }
				: {}),
			replicas: data.replicas || 1,
		},
		onSubmit,
	});

	return (
		<Card>
			<CardHeader>
				<CardTitle>Replicas</CardTitle>
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
				<Form {...form}>
					<form
						onSubmit={(e) => e.preventDefault()}
						className="flex flex-col gap-3"
					>
						<FormField
							control={form.control}
							name="replicas"
							render={({ field }) => (
								<FormItem className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 space-y-0">
									<FormLabel>Replicas</FormLabel>
									<div className="w-24 shrink-0">
										<FormControl>
											<Input
												placeholder="1"
												{...field}
												onChange={(e) => {
													const value = e.target.value;
													field.onChange(value === "" ? 0 : Number(value));
												}}
												type="number"
												value={field.value || ""}
											/>
										</FormControl>
									</div>
									<FormMessage className="basis-full text-right" />
								</FormItem>
							)}
						/>

						{type === "application" &&
							(registries && registries?.length === 0 ? (
								<p className="text-xs text-muted-foreground">
									Multi-node deploys need a{" "}
									<Link
										to="/settings/$section"
										params={{ section: "registry" }}
										className="text-foreground underline"
									>
										registry
									</Link>
									.
								</p>
							) : (
								<FormField
									control={form.control}
									name="registryId"
									render={({ field }) => (
										<FormItem className="flex flex-row items-center justify-between gap-3 space-y-0">
											<FormLabel>Registry</FormLabel>
											<Select
												onValueChange={field.onChange}
												value={field.value}
											>
												<SelectTrigger className="w-56">
													<SelectValue placeholder="Select a registry" />
												</SelectTrigger>
												<SelectContent>
													<SelectGroup>
														{registries?.map((registry) => (
															<SelectItem
																key={registry.registryId}
																value={registry.registryId}
															>
																{registry.registryName}
															</SelectItem>
														))}
														<SelectItem value={"none"}>None</SelectItem>
														<SelectLabel>
															Registries ({registries?.length})
														</SelectLabel>
													</SelectGroup>
												</SelectContent>
											</Select>
										</FormItem>
									)}
								/>
							))}
					</form>
				</Form>
				<Collapsible className="group/spec flex flex-col gap-2">
					<CollapsibleTrigger className="flex w-fit items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground">
						<ChevronRight className="size-3.5 transition-transform group-data-[state=open]/spec:rotate-90" />
						Advanced service spec
					</CollapsibleTrigger>
					<CollapsibleContent>
						<AddSwarmSettings id={id} type={type} values={data ?? undefined} />
					</CollapsibleContent>
				</Collapsible>
			</CardContent>
		</Card>
	);
};
