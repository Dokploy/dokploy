import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, FlaskConical, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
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

const AddRegistrySchema = z.object({
	registryName: z.string().min(1, {
		message: "Registry name is required",
	}),
	username: z.string().min(1, {
		message: "Username is required",
	}),
	password: z.string(),
	registryUrl: z
		.string()
		.optional()
		.refine(
			(val) => {
				// If empty or undefined, skip validation (field is optional)
				if (!val || val.trim().length === 0) {
					return true;
				}
				// Validate that it's a valid hostname (no protocol, no path, optional port)
				// Valid formats: example.com, registry.example.com, [::1], example.com:5000
				// Invalid: https://example.com, example.com/path
				const trimmed = val.trim();
				// Check for protocol or path - these are not allowed
				if (/^https?:\/\//i.test(trimmed) || trimmed.includes("/")) {
					return false;
				}
				// Basic hostname validation: allow alphanumeric, dots, hyphens, underscores, and IPv6 in brackets
				// Allow optional port at the end
				const hostnameRegex =
					/^(?:\[[^\]]+\]|[a-zA-Z0-9](?:[a-zA-Z0-9._-]{0,253}[a-zA-Z0-9])?)(?::\d+)?$/;
				return hostnameRegex.test(trimmed);
			},
			{
				message: "Host only, like ghcr.io. No https:// or path.",
			},
		),
	imagePrefix: z.string(),
	serverId: z.string().optional(),
	isEditing: z.boolean().optional(),
});

type AddRegistry = z.infer<typeof AddRegistrySchema>;

interface Props {
	registryId?: string;
}

export const HandleRegistry = ({ registryId }: Props) => {
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);

	const { data: registry } = api.registry.one.useQuery(
		{
			registryId: registryId || "",
		},
		{
			enabled: !!registryId,
		},
	);

	const { data: isCloud } = api.settings.isCloud.useQuery();

	const { mutateAsync, error, isError } = registryId
		? api.registry.update.useMutation()
		: api.registry.create.useMutation();
	const { data: deployServers } = api.server.withSSHKey.useQuery();
	const { data: buildServers } = api.server.buildServers.useQuery();
	const servers = [...(deployServers || []), ...(buildServers || [])];
	const {
		mutateAsync: testRegistry,
		isPending,
		error: testRegistryError,
		isError: testRegistryIsError,
	} = api.registry.testRegistry.useMutation();
	const {
		mutateAsync: testRegistryById,
		isPending: isPendingById,
		error: testRegistryByIdError,
		isError: testRegistryByIdIsError,
	} = api.registry.testRegistryById.useMutation();
	const form = useForm<AddRegistry>({
		defaultValues: {
			username: "",
			password: "",
			registryUrl: "",
			imagePrefix: "",
			registryName: "",
			serverId: "",
			isEditing: !!registryId,
		},
		resolver: zodResolver(
			AddRegistrySchema.refine(
				(data) => {
					// When creating a new registry, password is required
					if (
						!data.isEditing &&
						(!data.password || data.password.length === 0)
					) {
						return false;
					}
					return true;
				},
				{
					message: "Password is required",
					path: ["password"],
				},
			),
		),
	});

	const password = form.watch("password");
	const username = form.watch("username");
	const registryUrl = form.watch("registryUrl");
	const registryName = form.watch("registryName");
	const imagePrefix = form.watch("imagePrefix");
	const serverId = form.watch("serverId");
	const selectedServer = servers?.find(
		(server) => server.serverId === serverId,
	);

	useEffect(() => {
		if (registry) {
			form.reset({
				username: registry.username,
				password: "",
				registryUrl: registry.registryUrl,
				imagePrefix: registry.imagePrefix || "",
				registryName: registry.registryName,
				serverId: "",
				isEditing: true,
			});
		} else {
			form.reset({
				username: "",
				password: "",
				registryUrl: "",
				imagePrefix: "",
				registryName: "",
				serverId: "",
				isEditing: false,
			});
		}
	}, [form, form.reset, form.formState.isSubmitSuccessful, registry]);

	const onSubmit = async (data: AddRegistry) => {
		const payload: any = {
			registryName: data.registryName,
			username: data.username,
			registryUrl: data.registryUrl || "",
			registryType: "cloud",
			imagePrefix: data.imagePrefix,
			serverId: data.serverId,
			registryId: registryId || "",
		};

		// Only include password if it's been provided (not empty)
		// When editing, empty password means "keep the existing password"
		if (data.password && data.password.length > 0) {
			payload.password = data.password;
		}

		await mutateAsync(payload)
			.then(async (_data) => {
				await utils.registry.all.invalidate();
				toast.success(registryId ? "Registry updated" : "Registry added");
				setIsOpen(false);
			})
			.catch(() => {
				toast.error(
					registryId ? "Error updating a registry" : "Error adding a registry",
				);
			});
	};

	const onTest = async () => {
		if (registryId && (!password || password.length === 0)) {
			await testRegistryById({
				registryId: registryId || "",
				...(serverId && { serverId }),
			})
				.then((data) => {
					if (data) {
						toast.success("Registry Tested Successfully");
					} else {
						toast.error("Registry Test Failed");
					}
				})
				.catch(() => {
					toast.error("Error testing the registry");
				});
			return;
		}

		if (!registryId && (!password || password.length === 0)) {
			form.setError("password", {
				type: "manual",
				message: "Password is required",
			});
			return;
		}

		const validationResult = AddRegistrySchema.safeParse({
			username,
			password,
			registryUrl,
			registryName: "Dokploy Registry",
			imagePrefix,
			serverId,
			isEditing: !!registryId,
		});

		if (!validationResult.success) {
			for (const issue of validationResult.error.issues) {
				form.setError(issue.path[0] as any, {
					type: "manual",
					message: issue.message,
				});
			}
			return;
		}

		await testRegistry({
			username: username,
			password: password,
			registryUrl: registryUrl || "",
			registryName: registryName,
			registryType: "cloud",
			imagePrefix: imagePrefix,
			serverId: serverId,
		})
			.then((data) => {
				if (data) {
					toast.success("Registry Tested Successfully");
				} else {
					toast.error("Registry Test Failed");
				}
			})
			.catch(() => {
				toast.error("Error testing the registry");
			});
	};

	const serverField = (
		<FormField
			control={form.control}
			name="serverId"
			render={({ field }) => (
				<FormItem className="sm:col-span-2">
					<FormLabel>Server</FormLabel>
					<Select onValueChange={field.onChange} defaultValue={field.value}>
						<FormControl>
							<SelectTrigger className="w-full">
								<SelectValue
									placeholder={isCloud ? "Select a server" : "Dokploy server"}
								/>
							</SelectTrigger>
						</FormControl>
						<SelectContent>
							{deployServers && deployServers.length > 0 && (
								<SelectGroup>
									<SelectLabel>Deploy servers</SelectLabel>
									{deployServers.map((server) => (
										<SelectItem key={server.serverId} value={server.serverId}>
											{server.name}
										</SelectItem>
									))}
								</SelectGroup>
							)}
							{buildServers && buildServers.length > 0 && (
								<SelectGroup>
									<SelectLabel>Build servers</SelectLabel>
									{buildServers.map((server) => (
										<SelectItem key={server.serverId} value={server.serverId}>
											{server.name}
										</SelectItem>
									))}
								</SelectGroup>
							)}
							<SelectGroup>
								<SelectItem value="none">None</SelectItem>
							</SelectGroup>
						</SelectContent>
					</Select>
					<p className="text-xs text-muted-foreground">
						{registryId
							? "Not saved. Only used for docker login when you save or test."
							: selectedServer
								? `docker login runs on ${selectedServer.name}.`
								: isCloud
									? "Where docker login runs."
									: "Where docker login runs. Defaults to the Dokploy server."}
					</p>
					<FormMessage />
				</FormItem>
			)}
		/>
	);

	const errorMessage =
		testRegistryError?.message ||
		testRegistryByIdError?.message ||
		error?.message;

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				{registryId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="sm">
						<Plus className="size-3.5" />
						Add registry
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{registryId ? "Edit registry" : "Add registry"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-registry"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="registryName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder="my-registry" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="registryUrl"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Registry host</FormLabel>
										<FormControl>
											<Input placeholder="Empty for Docker Hub" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="username"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Username</FormLabel>
										<FormControl>
											<Input
												placeholder="username"
												autoComplete="username"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="password"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Password</FormLabel>
										<FormControl>
											<Input
												placeholder={
													registryId
														? "Leave blank to keep"
														: "Password or token"
												}
												autoComplete="one-time-code"
												{...field}
												type="password"
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							{isCloud && serverField}
						</div>

						<Collapsible className="rounded-lg border border-border">
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Advanced
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									{isCloud ? "Image prefix" : "Image prefix, server"}
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="grid gap-4 border-t border-border px-4 py-4 sm:grid-cols-2">
								<FormField
									control={form.control}
									name="imagePrefix"
									render={({ field }) => (
										<FormItem className="sm:col-span-2">
											<FormLabel>Image prefix</FormLabel>
											<FormControl>
												<Input {...field} placeholder="my-org" />
											</FormControl>
											<p className="text-xs text-muted-foreground">
												Prepended to images pushed to this registry.
											</p>
											<FormMessage />
										</FormItem>
									)}
								/>
								{!isCloud && serverField}
							</CollapsibleContent>
						</Collapsible>
					</form>
				</Form>

				{errorMessage && <p className="app-error">{errorMessage}</p>}

				<DialogFooter className="sm:justify-between">
					<Button
						type="button"
						variant="secondary"
						isLoading={isPending || isPendingById}
						onClick={onTest}
					>
						<FlaskConical />
						Test
					</Button>
					<div className="flex flex-col-reverse gap-2 sm:flex-row">
						<Button
							variant="secondary"
							type="button"
							onClick={() => setIsOpen(false)}
						>
							Cancel
						</Button>
						<Button
							isLoading={form.formState.isSubmitting}
							form="hook-form-registry"
							type="submit"
						>
							{!registryId && <Plus />}
							{registryId ? "Save" : "Add registry"}
						</Button>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
