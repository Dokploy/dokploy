import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import { Pencil, Plus, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { HandleSSHKeys } from "~/components/dashboard/settings/ssh-keys/handle-ssh-keys";
import { AlertBlock } from "~/components/shared/alert-block";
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
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { TabIndicator } from "~/components/ui/tab-indicator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { api } from "~/utils/api";
import {
	ConnectServer,
	ServerTypeField,
	useConnectServer,
} from "./connect-server";
import { SetupServer } from "./setup-server";

const Schema = z.object({
	name: z.string().min(1, {
		message: "Name is required",
	}),
	description: z.string().optional(),
	ipAddress: z.string().min(1, {
		message: "IP Address is required",
	}),
	port: z.number().optional(),
	username: z.string().optional(),
	sshKeyId: z.string().min(1, {
		message: "SSH Key is required",
	}),
	serverType: z.enum(["deploy", "build"]).default("deploy"),
	enableDockerCleanup: z.boolean().default(true),
});

type Schema = z.infer<typeof Schema>;

interface Props {
	serverId?: string;
	children?: React.ReactNode;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}

const VPS_PROVIDERS = [
	{
		name: "Hostinger",
		offer: "20% discount",
		href: "https://www.hostinger.com/vps-hosting?REFERRALCODE=1SIUMAURICI97",
	},
	{
		name: "DigitalOcean",
		offer: "$200 credits",
		href: "https://m.do.co/c/db24efd43f35",
	},
	{
		name: "Hetzner",
		offer: "€20 credits",
		href: "https://hetzner.cloud/?ref=vou4fhxJ1W2D",
	},
	{
		name: "American Cloud",
		offer: "$20 credits",
		href: "https://app.americancloud.com/register?ref=dokploy",
	},
	{ name: "Vultr", offer: "", href: "https://www.vultr.com/?ref=9679828" },
	{
		name: "Linode",
		offer: "",
		href: "https://www.linode.com/es/pricing/#compute-shared",
	},
];

export const HandleServers = ({
	serverId,
	children,
	open,
	onOpenChange,
}: Props) => {
	const utils = api.useUtils();
	const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
	const isOpen = open ?? uncontrolledOpen;
	const setIsOpen = onOpenChange ?? setUncontrolledOpen;
	const [setupServerId, setSetupServerId] = useState<string | null>(null);
	const [connectTab, setConnectTab] = useState("command");
	const connectSession = useConnectServer();
	const { data: canCreateMoreServers, refetch } =
		api.stripe.canCreateMoreServers.useQuery();

	const { data } = api.server.one.useQuery(
		{
			serverId: serverId || "",
		},
		{
			enabled: !!serverId,
		},
	);

	const isCloudServer = !!data?.isCloudServer;
	const { data: sshKeys } = api.sshKey.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCreateSshKey = !!permissions?.sshKeys.create;
	const { data: auth } = api.user.get.useQuery();
	const { mutateAsync, error, isPending, isError } = serverId
		? api.server.update.useMutation()
		: api.server.create.useMutation();
	const form = useForm({
		defaultValues: {
			description: "",
			name: "",
			ipAddress: "",
			port: 22,
			username: "root",
			sshKeyId: "",
			serverType: "deploy",
			enableDockerCleanup: true,
		},
		resolver: zodResolver(Schema),
	});

	useEffect(() => {
		form.reset({
			description: data?.description || "",
			name: data?.name || "",
			ipAddress: data?.ipAddress || "",
			port: data?.port || 22,
			username: data?.username || "root",
			sshKeyId: data?.sshKeyId || "",
			serverType: data?.serverType || "deploy",
			enableDockerCleanup: data?.enableDockerCleanup ?? true,
		});
	}, [form, form.reset, form.formState.isSubmitSuccessful, data]);

	useEffect(() => {
		refetch();
	}, [isOpen]);

	const onSubmit = async (data: Schema) => {
		await mutateAsync({
			name: data.name,
			description: data.description || "",
			ipAddress: data.ipAddress?.trim() || "",
			port: data.port || 22,
			username: data.username || "root",
			sshKeyId: data.sshKeyId || "",
			serverType: data.serverType || "deploy",
			enableDockerCleanup: data.enableDockerCleanup,
			serverId: serverId || "",
		})
			.then(async (_data) => {
				utils.server.invalidate();
				toast.success(serverId ? "Server Updated" : "Server Created");
				setIsOpen(false);
			})
			.catch(() => {
				toast.error(
					serverId ? "Error updating a server" : "Error creating a server",
				);
			});
	};

	const manualForm = (
		<>
			{isError && <AlertBlock type="error">{error?.message}</AlertBlock>}
			<Form {...form}>
				<form
					id="hook-form-add-server"
					onSubmit={form.handleSubmit(onSubmit)}
					className="grid w-full gap-4"
				>
					{!canCreateMoreServers && !serverId && (
						<p className="rounded-md border border-yellow-600/30 dark:border-yellow-500/30 bg-yellow-600/5 dark:bg-yellow-500/5 px-3 py-2 text-xs text-muted-foreground">
							<span className="font-medium text-yellow-600 dark:text-yellow-500">
								Server limit reached.
							</span>{" "}
							<Link
								to="/settings/$section"
								params={{ section: "billing" }}
								className="font-medium text-foreground underline-offset-2 hover:underline"
							>
								Add servers to your plan
							</Link>{" "}
							to create more.
						</p>
					)}
					<div className="grid gap-4 sm:grid-cols-2">
						<FormField
							control={form.control}
							name="name"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Name</FormLabel>
									<FormControl>
										<Input placeholder="Production" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="description"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Description</FormLabel>
									<FormControl>
										<Input placeholder="Optional" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</div>
					<ServerTypeField control={form.control} />
					{isCloudServer && (
						<AlertBlock type="info">
							This is a Cloud Server, so its IP, port, username and SSH key are
							managed by Dokploy Cloud.{" "}
							{auth?.role === "owner" && (
								<Link
									to="/settings/$section"
									params={{ section: "cloud-servers" }}
									className="underline"
								>
									Manage it in Billing → Cloud Servers
								</Link>
							)}
						</AlertBlock>
					)}
					<FormField
						control={form.control}
						name="sshKeyId"
						render={({ field }) => (
							<FormItem>
								<div className="flex items-center justify-between">
									<FormLabel>SSH key</FormLabel>
									{canCreateSshKey && !isCloudServer && (
										<HandleSSHKeys
											trigger={
												<Button
													type="button"
													variant="ghost"
													size="xs"
													className="text-muted-foreground"
												>
													<PlusIcon className="size-3.5" />
													New key
												</Button>
											}
											onCreated={(sshKey) =>
												form.setValue("sshKeyId", sshKey.sshKeyId, {
													shouldValidate: true,
												})
											}
										/>
									)}
								</div>
								<Select
									onValueChange={field.onChange}
									value={field.value}
									disabled={isCloudServer}
								>
									<SelectTrigger>
										<SelectValue placeholder="Select a key" />
									</SelectTrigger>
									<SelectContent emptyMessage="No SSH keys yet">
										<SelectGroup>
											{sshKeys?.map((sshKey) => (
												<SelectItem
													key={sshKey.sshKeyId}
													value={sshKey.sshKeyId}
												>
													{sshKey.name}
												</SelectItem>
											))}
										</SelectGroup>
									</SelectContent>
								</Select>
								{sshKeys?.length === 0 && !isCloudServer && (
									<p className="text-xs text-muted-foreground">
										{canCreateSshKey
											? "You don't have any SSH keys yet. Create one with New key."
											: "You don't have any SSH keys yet. Ask an admin to add one."}
									</p>
								)}
								<FormMessage />
							</FormItem>
						)}
					/>
					<div className="grid grid-cols-[1fr_6rem_1fr] gap-4">
						<FormField
							control={form.control}
							name="ipAddress"
							render={({ field }) => (
								<FormItem>
									<FormLabel>IP address</FormLabel>
									<FormControl>
										<Input
											placeholder="192.168.1.100"
											{...field}
											disabled={isCloudServer}
										/>
									</FormControl>

									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="port"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Port</FormLabel>
									<FormControl>
										<Input
											placeholder="22"
											{...field}
											disabled={isCloudServer}
											onChange={(e) => {
												const value = e.target.value;
												if (value === "") {
													field.onChange(0);
												} else {
													const number = Number.parseInt(value, 10);
													if (!Number.isNaN(number)) {
														field.onChange(number);
													}
												}
											}}
										/>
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
											placeholder="root"
											{...field}
											disabled={isCloudServer}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</div>

					<FormField
						control={form.control}
						name="enableDockerCleanup"
						render={({ field }) => (
							<FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 rounded-lg border border-border px-4 py-3">
								<div className="min-w-0">
									<FormLabel>Docker cleanup</FormLabel>
									<p className="text-xs text-muted-foreground">
										Prune unused images daily.
									</p>
								</div>
								<FormControl>
									<Switch
										checked={field.value}
										onCheckedChange={field.onChange}
									/>
								</FormControl>
							</FormItem>
						)}
					/>
				</form>

				<DialogFooter>
					<Button
						isLoading={isPending}
						disabled={!canCreateMoreServers && !serverId}
						form="hook-form-add-server"
						type="submit"
					>
						{!serverId && <Plus />}
						{serverId ? "Update" : "Create"}
					</Button>
				</DialogFooter>
			</Form>
		</>
	);

	return (
		<>
			<Dialog open={isOpen} onOpenChange={setIsOpen}>
				{open !== undefined ? null : children ? (
					<DialogTrigger asChild>{children}</DialogTrigger>
				) : serverId ? (
					<DialogTrigger asChild>
						<DropdownMenuItem
							className="w-full cursor-pointer "
							onSelect={(e) => {
								e.preventDefault();
							}}
						>
							<Pencil className="text-muted-foreground" />
							Edit Server
						</DropdownMenuItem>
					</DialogTrigger>
				) : (
					<DialogTrigger asChild>
						<Button className="cursor-pointer space-x-3">
							<PlusIcon className="h-4 w-4" />
							Create Server
						</Button>
					</DialogTrigger>
				)}
				<DialogContent
					className="sm:max-w-xl"
					resizeKey={connectTab}
					onCloseAutoFocus={(e) => e.preventDefault()}
				>
					<DialogHeader>
						<DialogTitle>{serverId ? "Edit server" : "New server"}</DialogTitle>
					</DialogHeader>
					{!isCloudServer && !serverId && (
						<p className="text-xs text-muted-foreground">
							Need a VPS?{" "}
							{VPS_PROVIDERS.map((provider, i) => (
								<span key={provider.name}>
									{i > 0 && " · "}
									<a
										href={provider.href}
										target="_blank"
										rel="noopener noreferrer"
										title={provider.offer}
										className="text-foreground underline-offset-2 hover:underline"
									>
										{provider.name}
									</a>
								</span>
							))}
						</p>
					)}
					{serverId ? (
						manualForm
					) : (
						<Tabs value={connectTab} onValueChange={setConnectTab}>
							<TabsList className="relative isolate grid w-full grid-cols-2">
								<TabsTrigger value="command">Run a command</TabsTrigger>
								<TabsTrigger value="manual">Manual (SSH)</TabsTrigger>
								<TabIndicator variant="tab" />
							</TabsList>
							<TabsContent
								value="command"
								forceMount
								className="pt-2 data-[state=inactive]:hidden"
							>
								<ConnectServer
									session={connectSession}
									onClose={() => setIsOpen(false)}
									onCompleteSetup={(id) => {
										setIsOpen(false);
										setSetupServerId(id);
									}}
								/>
							</TabsContent>
							<TabsContent value="manual" className="grid gap-4 pt-2">
								{manualForm}
							</TabsContent>
						</Tabs>
					)}
				</DialogContent>
			</Dialog>
			{setupServerId && (
				<SetupServer
					serverId={setupServerId}
					open
					defaultTab="setup"
					onOpenChange={(open) => {
						if (!open) {
							setSetupServerId(null);
							utils.server.invalidate();
						}
					}}
				/>
			)}
		</>
	);
};
