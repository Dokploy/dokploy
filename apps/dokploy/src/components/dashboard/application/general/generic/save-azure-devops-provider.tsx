import { VALID_BRANCH_REGEX } from "@dokploy/server/utils/git-branch-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { CheckIcon, ChevronsUpDown } from "lucide-react";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AlertBlock } from "~/components/shared/alert-block";
import { CancelSourceButton } from "~/components/shared/source-picker";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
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
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const Schema = z.object({
	azureDevopsId: z.string().min(1, "Azure DevOps account is required"),
	project: z.string().min(1, "Repository is required"),
	repository: z.string().min(1, "Repository is required"),
	branch: z
		.string()
		.min(1, "Branch is required")
		.regex(VALID_BRANCH_REGEX, "Invalid branch name"),
	path: z.string().min(1, "Path is required"),
	enableSubmodules: z.boolean(),
});

type Schema = z.infer<typeof Schema>;

interface Props {
	id: string;
	type: "application" | "compose";
}

export const SaveAzureDevopsProvider = ({ id, type }: Props) => {
	const { data: providers } = api.azureDevops.azureDevopsProviders.useQuery();
	const application = api.application.one.useQuery(
		{ applicationId: id },
		{ enabled: type === "application" },
	);
	const compose = api.compose.one.useQuery(
		{ composeId: id },
		{ enabled: type === "compose" },
	);
	const service = type === "application" ? application : compose;
	const saveApplication = api.application.saveAzureDevopsProvider.useMutation();
	const saveCompose = api.compose.update.useMutation();

	const form = useForm<Schema>({
		defaultValues: {
			azureDevopsId: "",
			project: "",
			repository: "",
			branch: "",
			path: type === "application" ? "/" : "./docker-compose.yml",
			enableSubmodules: false,
		},
		resolver: zodResolver(Schema),
	});

	const azureDevopsId = form.watch("azureDevopsId");
	const project = form.watch("project");
	const repository = form.watch("repository");

	const {
		data: repositories,
		isLoading: isLoadingRepositories,
		error,
	} = api.azureDevops.getRepositories.useQuery(
		{ azureDevopsId },
		{ enabled: !!azureDevopsId },
	);

	const { data: branches, isLoading: isLoadingBranches } =
		api.azureDevops.getBranches.useQuery(
			{ azureDevopsId, project, repository },
			{ enabled: !!azureDevopsId && !!project && !!repository },
		);

	useEffect(() => {
		const data = service.data;
		if (data) {
			form.reset({
				azureDevopsId: data.azureDevopsId || "",
				project: data.azureDevopsProject || "",
				repository: data.azureDevopsRepository || "",
				branch: data.azureDevopsBranch || "",
				path:
					"composePath" in data
						? data.composePath || "./docker-compose.yml"
						: data.azureDevopsBuildPath || "/",
				enableSubmodules: data.enableSubmodules ?? false,
			});
		}
	}, [form, id, !!service.data]);

	const onSubmit = async (values: Schema) => {
		const promise =
			type === "application"
				? saveApplication.mutateAsync({
						applicationId: id,
						azureDevopsId: values.azureDevopsId,
						azureDevopsProject: values.project,
						azureDevopsRepository: values.repository,
						azureDevopsBranch: values.branch,
						azureDevopsBuildPath: values.path,
						enableSubmodules: values.enableSubmodules,
					})
				: saveCompose.mutateAsync({
						composeId: id,
						sourceType: "azure-devops",
						azureDevopsId: values.azureDevopsId,
						azureDevopsProject: values.project,
						azureDevopsRepository: values.repository,
						azureDevopsBranch: values.branch,
						composePath: values.path,
						enableSubmodules: values.enableSubmodules,
						composeStatus: "idle",
					});
		await promise
			.then(async () => {
				toast.success("Service Provider Saved");
				await service.refetch();
			})
			.catch(() => {
				toast.error("Error saving the Azure DevOps provider");
			});
	};

	return (
		<Form {...form}>
			<form
				onSubmit={form.handleSubmit(onSubmit)}
				className="grid w-full gap-4 py-3"
			>
				{error && <AlertBlock type="error">{error.message}</AlertBlock>}
				<div className="grid md:grid-cols-2 gap-4">
					<FormField
						control={form.control}
						name="azureDevopsId"
						render={({ field }) => (
							<FormItem className="md:col-span-2">
								<FormLabel>Azure DevOps Account</FormLabel>
								<Select
									value={field.value}
									onValueChange={(value) => {
										field.onChange(value);
										form.setValue("project", "");
										form.setValue("repository", "");
										form.setValue("branch", "");
									}}
								>
									<FormControl>
										<SelectTrigger>
											<SelectValue placeholder="Select an Azure DevOps Account" />
										</SelectTrigger>
									</FormControl>
									<SelectContent>
										{providers?.map((provider) => (
											<SelectItem
												key={provider.azureDevopsId}
												value={provider.azureDevopsId}
											>
												{provider.gitProvider.name}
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
						name="repository"
						render={({ field }) => (
							<FormItem className="md:col-span-2 flex flex-col">
								<FormLabel>Repository</FormLabel>
								<Popover>
									<PopoverTrigger asChild>
										<FormControl>
											<Button
												variant="outline"
												className={cn(
													"w-full justify-between",
													!field.value && "text-muted-foreground",
												)}
											>
												{isLoadingRepositories
													? "Loading...."
													: field.value
														? `${project} / ${field.value}`
														: "Select repository"}
												<ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
											</Button>
										</FormControl>
									</PopoverTrigger>
									<PopoverContent
										className="w-[var(--radix-popover-trigger-width)] p-0"
										align="start"
									>
										<Command>
											<CommandInput
												placeholder="Search repository..."
												className="h-9"
											/>
											<CommandList className="max-h-96">
												<CommandEmpty>
													{isLoadingRepositories
														? "Loading Repositories...."
														: "No repositories found."}
												</CommandEmpty>
												<CommandGroup>
													{repositories?.map((repo) => (
														<CommandItem
															key={repo.id}
															value={`${repo.project}/${repo.name}`}
															onSelect={() => {
																form.setValue("project", repo.project);
																form.setValue("repository", repo.name);
																form.setValue("branch", "");
															}}
														>
															<span className="flex min-w-0 items-center gap-2">
																<span className="truncate">{repo.name}</span>
																<span className="text-muted-foreground text-xs">
																	{repo.project}
																</span>
															</span>
															<CheckIcon
																className={cn(
																	"ml-auto h-4 w-4",
																	repo.name === field.value &&
																		repo.project === project
																		? "opacity-100"
																		: "opacity-0",
																)}
															/>
														</CommandItem>
													))}
												</CommandGroup>
											</CommandList>
										</Command>
									</PopoverContent>
								</Popover>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="branch"
						render={({ field }) => (
							<FormItem className="flex flex-col">
								<FormLabel>Branch</FormLabel>
								<Popover>
									<PopoverTrigger asChild>
										<FormControl>
											<Button
												variant="outline"
												className={cn(
													"w-full justify-between",
													!field.value && "text-muted-foreground",
												)}
											>
												{isLoadingBranches
													? "Loading...."
													: field.value || "Select branch"}
												<ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
											</Button>
										</FormControl>
									</PopoverTrigger>
									<PopoverContent
										className="w-[var(--radix-popover-trigger-width)] p-0"
										align="start"
									>
										<Command>
											<CommandInput
												placeholder="Search branch..."
												className="h-9"
											/>
											<CommandList className="max-h-96">
												<CommandEmpty>
													{isLoadingBranches
														? "Loading Branches...."
														: "No branch found."}
												</CommandEmpty>
												<CommandGroup>
													{branches?.map((branch) => (
														<CommandItem
															key={branch.name}
															value={branch.name}
															onSelect={() =>
																form.setValue("branch", branch.name)
															}
														>
															<span className="truncate">{branch.name}</span>
															<CheckIcon
																className={cn(
																	"ml-auto h-4 w-4",
																	branch.name === field.value
																		? "opacity-100"
																		: "opacity-0",
																)}
															/>
														</CommandItem>
													))}
												</CommandGroup>
											</CommandList>
										</Command>
									</PopoverContent>
								</Popover>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="path"
						render={({ field }) => (
							<FormItem>
								<FormLabel>
									{type === "application" ? "Build Path" : "Compose Path"}
								</FormLabel>
								<FormControl>
									<Input {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="enableSubmodules"
						render={({ field }) => (
							<FormItem className="flex flex-row items-center space-x-2 space-y-0">
								<FormControl>
									<Switch
										checked={field.value}
										onCheckedChange={field.onChange}
									/>
								</FormControl>
								<FormLabel>Enable Submodules</FormLabel>
							</FormItem>
						)}
					/>
				</div>
				<div className="flex w-full justify-end gap-2">
					<CancelSourceButton />
					<Button
						isLoading={saveApplication.isPending || saveCompose.isPending}
						type="submit"
						className="w-fit"
					>
						Save
					</Button>
				</div>
			</form>
		</Form>
	);
};
