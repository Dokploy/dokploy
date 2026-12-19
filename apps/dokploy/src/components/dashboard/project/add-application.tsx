import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useNavigate } from "@tanstack/react-router";
import { AppWindow, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CreateMenuItemContent } from "~/components/dashboard/project/create-menu-item";
import { BillingLink } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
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
import { slugify } from "~/lib/slug";
import { api } from "~/utils/api";
import { APP_NAME_MESSAGE, APP_NAME_REGEX } from "~/utils/schema";

const AddTemplateSchema = z.object({
	name: z.string().min(1, {
		message: "Name is required",
	}),
	appName: z
		.string()
		.min(1, {
			message: "App name is required",
		})
		.regex(APP_NAME_REGEX, {
			message: APP_NAME_MESSAGE,
		}),
	description: z.string().optional(),
	serverId: z.string().optional(),
});

type AddTemplate = z.infer<typeof AddTemplateSchema>;

interface Props {
	trigger?: React.ReactNode;
	onClose?: () => void;
	environmentId: string;
	projectName?: string;
}

export const AddApplication = ({
	trigger,
	onClose,
	environmentId,
	projectName,
}: Props) => {
	const utils = api.useUtils();
	const navigate = useNavigate();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: webServerSettings } =
		api.settings.getWebServerSettings.useQuery();
	const showLocalOption = !isCloud && !webServerSettings?.remoteServersOnly;
	const [visible, setVisible] = useState(false);
	const wasOpen = useRef(false);
	useEffect(() => {
		if (wasOpen.current && !visible) onClose?.();
		wasOpen.current = visible;
	}, [visible, onClose]);
	const slug = slugify(projectName);
	const { data: servers } = api.server.withSSHKey.useQuery();

	const hasServers = servers && servers.length > 0;
	// Show dropdown logic based on cloud environment
	// Cloud: show only if there are remote servers (no Dokploy option)
	// Self-hosted: show only if there are remote servers (Dokploy is default, hide if no remote servers)
	const shouldShowServerDropdown = hasServers;

	const { mutateAsync, isPending, error, isError } =
		api.application.create.useMutation();

	const form = useForm<AddTemplate>({
		defaultValues: {
			name: "",
			appName: `${slug}-`,
			description: "",
		},
		resolver: zodResolver(AddTemplateSchema),
	});

	const onSubmit = async (data: AddTemplate) => {
		await mutateAsync({
			name: data.name,
			appName: data.appName,
			description: data.description,
			serverId: data.serverId === "dokploy" ? undefined : data.serverId,
			environmentId,
		})
			.then(async (application) => {
				toast.success("Service Created");
				form.reset();
				setVisible(false);
				await utils.environment.one.invalidate({
					environmentId,
				});
				if (application) {
					navigate({
						to: ".",
						search: (prev) => ({
							...prev,
							service: application.applicationId,
							tab: "general",
						}),
					});
				}
			})
			.catch(() => {
				toast.error("Error creating the service");
			});
	};

	return (
		<Dialog open={visible} onOpenChange={setVisible}>
			{trigger ? (
				<DialogTrigger asChild>{trigger}</DialogTrigger>
			) : (
				<DialogTrigger className="w-full">
					<DropdownMenuItem
						className="w-full cursor-pointer"
						onSelect={(e) => e.preventDefault()}
					>
						<CreateMenuItemContent icon={AppWindow} label="Application" />
					</DropdownMenuItem>
				</DialogTrigger>
			)}
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>New application</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input
												autoFocus
												placeholder="Frontend"
												{...field}
												onChange={(e) => {
													const val = e.target.value || "";
													form.setValue(
														"appName",
														`${slug}-${slugify(val.trim())}`,
													);
													field.onChange(val);
												}}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="appName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Service name</FormLabel>
										<FormControl>
											<Input
												placeholder="my-app"
												className="font-mono"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						{shouldShowServerDropdown && (
							<FormField
								control={form.control}
								name="serverId"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Server</FormLabel>
										<Select
											onValueChange={field.onChange}
											defaultValue={
												field.value || (showLocalOption ? "dokploy" : undefined)
											}
										>
											<SelectTrigger>
												<SelectValue placeholder="Select a server" />
											</SelectTrigger>
											<SelectContent>
												{showLocalOption && (
													<SelectItem value="dokploy">Dokploy</SelectItem>
												)}
												{servers?.map((server) => (
													<SelectItem
														key={server.serverId}
														value={server.serverId}
													>
														{server.name}
														<span className="ml-2 text-xs text-muted-foreground">
															{server.ipAddress}
														</span>
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}
						<FormField
							control={form.control}
							name="description"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Description</FormLabel>
									<FormControl>
										<Input
											placeholder="Optional"
											{...field}
											value={field.value ?? ""}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						{isError && (
							<p className="app-error">
								{error?.message}
								<BillingLink message={error?.message} />
							</p>
						)}
					</form>
					<DialogFooter>
						<Button isLoading={isPending} form="hook-form" type="submit">
							<Plus />
							Create
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
