import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { PenBoxIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AzureDevopsIcon } from "~/components/icons/data-tools-icons";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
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
import { api } from "~/utils/api";

const Schema = z.object({
	name: z.string().min(1, { message: "Name is required" }),
	organizationUrl: z.string().url({ message: "Must be a valid URL" }),
	personalAccessToken: z.string(),
});

type Schema = z.infer<typeof Schema>;

interface Props {
	azureDevopsId?: string;
}

export const HandleAzureDevopsProvider = ({ azureDevopsId }: Props) => {
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const { data } = api.azureDevops.one.useQuery(
		{ azureDevopsId: azureDevopsId || "" },
		{ enabled: !!azureDevopsId && isOpen },
	);
	const create = api.azureDevops.create.useMutation();
	const update = api.azureDevops.update.useMutation();
	const testConnection = api.azureDevops.testConnection.useMutation();
	const mutation = azureDevopsId ? update : create;

	const form = useForm<Schema>({
		defaultValues: { name: "", organizationUrl: "", personalAccessToken: "" },
		resolver: zodResolver(Schema),
	});

	useEffect(() => {
		form.reset({
			name: data?.gitProvider.name || "",
			organizationUrl: data?.organizationUrl || "",
			personalAccessToken: "",
		});
	}, [form, isOpen, data]);

	const onSubmit = async (values: Schema) => {
		if (!azureDevopsId && !values.personalAccessToken) {
			form.setError("personalAccessToken", {
				message: "Personal Access Token is required",
			});
			return;
		}
		const promise = azureDevopsId
			? update.mutateAsync({ ...values, azureDevopsId })
			: create.mutateAsync(values);
		await promise
			.then(async () => {
				await utils.gitProvider.getAll.invalidate();
				toast.success("Azure DevOps saved successfully");
				setIsOpen(false);
			})
			.catch(() => {
				toast.error("Error saving Azure DevOps");
			});
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				{azureDevopsId ? (
					<Button
						variant="ghost"
						size="icon"
						className="group hover:bg-blue-500/10"
					>
						<PenBoxIcon className="size-3.5 text-primary group-hover:text-blue-500" />
					</Button>
				) : (
					<Button variant="secondary" className="flex items-center space-x-1">
						<AzureDevopsIcon />
						<span>Azure DevOps</span>
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						Azure DevOps Provider <AzureDevopsIcon className="size-5" />
					</DialogTitle>
				</DialogHeader>

				{mutation.isError && (
					<AlertBlock type="error">{mutation.error?.message}</AlertBlock>
				)}
				<Form {...form}>
					<form
						onSubmit={form.handleSubmit(onSubmit)}
						className="flex flex-col gap-4"
					>
						<p className="text-muted-foreground text-sm">
							Create a Personal Access Token in Azure DevOps (User settings →
							Personal access tokens) with the <b>Code (Read)</b> scope.
						</p>
						<FormField
							control={form.control}
							name="name"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Name</FormLabel>
									<FormControl>
										<Input placeholder="my-azure-devops" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="organizationUrl"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Organization URL</FormLabel>
									<FormControl>
										<Input
											placeholder="https://dev.azure.com/my-organization"
											{...field}
										/>
									</FormControl>
									<FormDescription>
										For Azure DevOps Server use the collection URL, e.g.
										https://devops.example.com/DefaultCollection
									</FormDescription>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="personalAccessToken"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Personal Access Token</FormLabel>
									<FormControl>
										<Input
											type="password"
											placeholder={
												azureDevopsId
													? "Leave empty to keep the current token"
													: "Personal Access Token"
											}
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<div className="flex w-full justify-between gap-4">
							<Button
								type="button"
								variant="secondary"
								isLoading={testConnection.isPending}
								onClick={async () => {
									if (!(await form.trigger("organizationUrl"))) return;
									const { organizationUrl, personalAccessToken } =
										form.getValues();
									await testConnection
										.mutateAsync({
											azureDevopsId,
											organizationUrl,
											personalAccessToken,
										})
										.then((message) => toast.info(message))
										.catch((error) => toast.error(error.message));
								}}
							>
								Test Connection
							</Button>
							<Button type="submit" isLoading={form.formState.isSubmitting}>
								{azureDevopsId ? "Update" : "Configure"}
							</Button>
						</div>
					</form>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
