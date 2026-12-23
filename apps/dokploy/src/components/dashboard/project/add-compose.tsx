import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useNavigate } from "@tanstack/react-router";
import { Layers, Plus } from "lucide-react";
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
import { TabIndicator } from "~/components/ui/tab-indicator";
import { slugify } from "~/lib/slug";
import { api } from "~/utils/api";
import { APP_NAME_MESSAGE, APP_NAME_REGEX } from "~/utils/schema";

const AddComposeSchema = z.object({
	composeType: z.enum(["docker-compose", "stack"]).optional(),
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

type AddCompose = z.infer<typeof AddComposeSchema>;

interface Props {
	trigger?: React.ReactNode;
	onClose?: () => void;
	environmentId: string;
	projectName?: string;
}

export const AddCompose = ({
	trigger,
	onClose,
	environmentId,
	projectName,
}: Props) => {
	const utils = api.useUtils();
	const navigate = useNavigate();
	const [visible, setVisible] = useState(false);
	const wasOpen = useRef(false);
	useEffect(() => {
		if (wasOpen.current && !visible) onClose?.();
		wasOpen.current = visible;
	}, [visible, onClose]);
	const slug = slugify(projectName);
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: webServerSettings } =
		api.settings.getWebServerSettings.useQuery();
	const showLocalOption = !isCloud && !webServerSettings?.remoteServersOnly;
	const { data: servers } = api.server.withSSHKey.useQuery();
	const { mutateAsync, isPending, error, isError } =
		api.compose.create.useMutation();

	const hasServers = servers && servers.length > 0;
	// Show dropdown logic based on cloud environment
	// Cloud: show only if there are remote servers (no Dokploy option)
	// Self-hosted: show only if there are remote servers (Dokploy is default, hide if no remote servers)
	const shouldShowServerDropdown = hasServers;

	const form = useForm<AddCompose>({
		defaultValues: {
			name: "",
			description: "",
			composeType: "docker-compose",
			appName: `${slug}-`,
		},
		resolver: zodResolver(AddComposeSchema),
	});

	useEffect(() => {
		form.reset();
	}, [form, form.reset, form.formState.isSubmitSuccessful]);

	const onSubmit = async (data: AddCompose) => {
		await mutateAsync({
			name: data.name,
			description: data.description,
			environmentId,
			composeType: data.composeType,
			appName: data.appName,
			serverId: data.serverId === "dokploy" ? undefined : data.serverId,
		})
			.then(async (compose) => {
				toast.success("Compose Created");
				setVisible(false);
				// Invalidate the project query to refresh the environment data
				await utils.environment.one.invalidate({
					environmentId,
				});
				// Invalidate the project query to refresh the project data for the advance-breadcrumb
				await utils.project.all.invalidate();
				navigate({
					to: ".",
					search: (prev) => ({
						...prev,
						service: compose.composeId,
						tab: "general",
					}),
				});
			})
			.catch(() => {
				toast.error("Error creating the compose");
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
						<CreateMenuItemContent icon={Layers} label="Compose" />
					</DropdownMenuItem>
				</DialogTrigger>
			)}
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>New compose</DialogTitle>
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
												placeholder="Monitoring stack"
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
						<FormField
							control={form.control}
							name="composeType"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Type</FormLabel>
									<div className="relative isolate grid grid-cols-2 gap-1 rounded-lg border border-border p-1">
										{(
											[
												["docker-compose", "Docker Compose"],
												["stack", "Stack (Swarm)"],
											] as const
										).map(([value, label]) => (
											<button
												key={value}
												type="button"
												aria-pressed={field.value === value}
												onClick={() => field.onChange(value)}
												className={
													field.value === value
														? "h-8 rounded-md bg-foreground/10 text-sm font-medium text-foreground ring-1 ring-muted-foreground/30"
														: "h-8 rounded-md text-sm text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
												}
											>
												{label}
											</button>
										))}
										<TabIndicator variant="segment" />
									</div>
									<FormMessage />
								</FormItem>
							)}
						/>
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
