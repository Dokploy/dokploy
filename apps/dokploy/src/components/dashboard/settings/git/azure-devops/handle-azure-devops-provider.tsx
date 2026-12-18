import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Pencil, PlugZap, Plus, Save, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";
import { FormError } from "../advanced-section";

const Schema = z.object({
	name: z.string().min(1, { message: "Name is required" }),
	organizationUrl: z.string().url({ message: "Must be a valid URL" }),
	personalAccessToken: z.string(),
});

type Schema = z.infer<typeof Schema>;

export const AzureDevopsProviderForm = ({
	azureDevopsId,
	onClose,
}: {
	azureDevopsId?: string;
	onClose: () => void;
}) => {
	const utils = api.useUtils();
	const { data } = api.azureDevops.one.useQuery(
		{ azureDevopsId: azureDevopsId || "" },
		{ enabled: !!azureDevopsId },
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
	}, [form, data]);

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
				toast.success("Azure DevOps saved");
				onClose();
			})
			.catch(() => {
				toast.error("Error saving Azure DevOps");
			});
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
				<p className="text-xs leading-relaxed text-muted-foreground">
					Create a personal access token in Azure DevOps (User settings →
					Personal access tokens) with the Code (Read) scope.
				</p>
				<div className="grid gap-4 sm:grid-cols-2">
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
						name="personalAccessToken"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Access token</FormLabel>
								<FormControl>
									<Input
										type="password"
										placeholder={
											azureDevopsId ? "Unchanged" : "Personal access token"
										}
										{...field}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="organizationUrl"
						render={({ field }) => (
							<FormItem className="sm:col-span-2">
								<FormLabel>Organization URL</FormLabel>
								<FormControl>
									<Input
										placeholder="https://dev.azure.com/my-organization"
										{...field}
									/>
								</FormControl>
								<p className="text-xs text-muted-foreground">
									For Azure DevOps Server, use the collection URL
								</p>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>

				<FormError message={mutation.error?.message} />

				<DialogFooter className="sm:justify-between">
					<Button
						type="button"
						variant="secondary"
						isLoading={testConnection.isPending}
						onClick={async () => {
							if (!(await form.trigger("organizationUrl"))) return;
							const { organizationUrl, personalAccessToken } = form.getValues();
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
						<PlugZap />
						Test connection
					</Button>
					<div className="flex gap-2">
						<Button variant="secondary" type="button" onClick={onClose}>
							<X />
							Cancel
						</Button>
						<Button type="submit" isLoading={form.formState.isSubmitting}>
							{azureDevopsId ? <Save /> : <Plus />}
							{azureDevopsId ? "Save" : "Add Azure DevOps"}
						</Button>
					</div>
				</DialogFooter>
			</form>
		</Form>
	);
};

export const EditAzureDevopsProvider = ({
	azureDevopsId,
}: {
	azureDevopsId: string;
}) => {
	const [isOpen, setIsOpen] = useState(false);
	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					aria-label="Edit"
				>
					<Pencil className="size-3.5" />
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Edit Azure DevOps</DialogTitle>
				</DialogHeader>
				{isOpen && (
					<AzureDevopsProviderForm
						azureDevopsId={azureDevopsId}
						onClose={() => setIsOpen(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
};
