import {
	STRONG_PASSWORD_MESSAGE,
	STRONG_PASSWORD_REGEX,
} from "@dokploy/server/utils/password-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import { format, formatDistanceToNow } from "date-fns";
import { Pencil, Trash2 } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AddApiKey } from "~/components/dashboard/settings/api/add-api-key";
import { API_KEY_ACCESS_LABELS } from "~/components/dashboard/settings/api/api-key-access-fields";
import { LinkingAccount } from "~/components/dashboard/settings/linking-account/linking-account";
import { TransferOwnership } from "~/components/dashboard/settings/ownership/transfer-ownership";
import { AvatarPicker } from "~/components/dashboard/settings/profile/avatar-picker";
import { Configure2FA } from "~/components/dashboard/settings/profile/configure-2fa";
import { DeleteAccount } from "~/components/dashboard/settings/profile/delete-account";
import { Enable2FA } from "~/components/dashboard/settings/profile/enable-2fa";
import { ManagePasskeys } from "~/components/dashboard/settings/profile/manage-passkeys";
import { DialogAction } from "~/components/shared/dialog-action";
import { StatusPill } from "~/components/shared/list-states";
import { UserAvatar } from "~/components/shared/user-avatar";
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
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

export function ProfileSection() {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data } = api.user.get.useQuery();
	const { data: hasPassword } = api.user.hasPassword.useQuery();

	if (!data) return null;

	return (
		<div className="flex flex-col">
			<IdentityHero />
			<Block
				title="Personal details"
				description="How you appear to the rest of your organization."
			>
				<DetailsForm />
			</Block>
			{hasPassword && (
				<Block
					title="Password"
					description="Use at least 8 characters with upper and lower case letters, a number and a symbol."
				>
					<PasswordForm />
				</Block>
			)}
			<Block
				title="Security"
				description="Extra layers that protect your sign-in."
			>
				<SecurityPanel isCloud={!!isCloud} />
			</Block>
			{isCloud && (
				<Block
					title="Connected accounts"
					description="Sign in with Google or GitHub."
				>
					<div className={panel}>
						<LinkingAccount />
					</div>
				</Block>
			)}
			{permissions?.api.read && (
				<Block
					title="API keys"
					description="Tokens for the Dokploy API and CLI. Treat them like passwords."
				>
					<ApiKeysPanel />
				</Block>
			)}
			{!isCloud && data.isInstanceOwner && (
				<Block
					title="MCP"
					description="Let AI clients like Claude or Cursor manage your services. Each user signs in and chooses what to connect."
				>
					<McpPanel />
				</Block>
			)}
			<ConnectedApps />
			{data.isInstanceOwner && (
				<Block
					title="Ownership"
					description="Hand this instance and the organizations you own to another user."
				>
					<div className={panel}>
						<TransferOwnership />
					</div>
				</Block>
			)}
			{isCloud && data.role === "owner" && (
				<Block
					title="Danger zone"
					description="Irreversible actions on your account."
				>
					<div className={cn(panel, "border-destructive/30")}>
						<DeleteAccount />
					</div>
				</Block>
			)}
		</div>
	);
}

function IdentityHero() {
	const utils = api.useUtils();
	const { data } = api.user.get.useQuery();
	const { mutateAsync, isPending } = api.user.update.useMutation();

	if (!data) return null;
	const { user } = data;
	const name = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim();

	const setImage = async (image: string) => {
		try {
			await mutateAsync({ image });
			await utils.user.get.invalidate();
			toast.success("Avatar updated");
		} catch (error) {
			toast.error("Error updating the avatar", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
	};

	return (
		<div className="mb-2 rounded-lg border border-border">
			<div className="flex items-center gap-4 px-4 py-4">
				<Popover>
					<PopoverTrigger asChild>
						<button
							type="button"
							aria-label="Change avatar"
							disabled={isPending}
							className="group relative size-12 shrink-0 rounded-full ring-1 ring-border transition hover:ring-muted-foreground"
						>
							<UserAvatar
								image={user.image}
								name={name || user.email}
								className="size-12 text-base"
							/>
							<span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition group-hover:opacity-100">
								<Pencil className="size-3.5" />
							</span>
						</button>
					</PopoverTrigger>
					<PopoverContent align="start" className="w-[352px] p-4">
						<p className="mb-3 text-[13px] text-muted-foreground">
							Pick an avatar, upload an image or choose a color.
						</p>
						<AvatarPicker
							value={user.image || ""}
							onChange={setImage}
							email={user.email}
							name={name || user.email}
						/>
					</PopoverContent>
				</Popover>

				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="truncate font-medium text-sm">
						{name || "Unnamed"}
					</span>
					<span className="truncate text-xs text-muted-foreground">
						{user.email}
						{data.createdAt &&
							` · member since ${format(new Date(data.createdAt), "MMM yyyy")}`}
					</span>
				</div>
				<div className="flex shrink-0 items-center gap-2 max-sm:hidden">
					<StatusPill tone={user.twoFactorEnabled ? "success" : "muted"}>
						2FA {user.twoFactorEnabled ? "on" : "off"}
					</StatusPill>
					<span className="inline-flex h-6 items-center rounded-md border border-border px-2 text-xs capitalize text-foreground/85">
						{data.role}
					</span>
				</div>
			</div>
		</div>
	);
}

function DetailsForm() {
	const utils = api.useUtils();
	const { data } = api.user.get.useQuery();
	const { mutateAsync, isPending } = api.user.update.useMutation();

	const form = useForm({
		defaultValues: { firstName: "", lastName: "", email: "" },
		resolver: zodResolver(
			z.object({
				firstName: z.string(),
				lastName: z.string(),
				email: z.string().trim().email("Please enter a valid email address"),
			}),
		),
	});

	useEffect(() => {
		if (!data) return;
		form.reset({
			firstName: data.user.firstName || "",
			lastName: data.user.lastName || "",
			email: data.user.email || "",
		});
	}, [form, data]);

	const onSubmit = form.handleSubmit(async (values) => {
		try {
			await mutateAsync({
				firstName: values.firstName,
				lastName: values.lastName,
				email: values.email.toLowerCase(),
			});
			await utils.user.get.invalidate();
			toast.success("Profile updated");
		} catch (error) {
			toast.error("Error updating the profile", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
	});

	return (
		<Form {...form}>
			<form onSubmit={onSubmit} className={panel}>
				<div className="grid gap-4 p-4 sm:grid-cols-2">
					<FormField
						control={form.control}
						name="firstName"
						render={({ field }) => (
							<FormItem>
								<FormLabel>First name</FormLabel>
								<FormControl>
									<Input placeholder="John" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="lastName"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Last name</FormLabel>
								<FormControl>
									<Input placeholder="Doe" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="email"
						render={({ field }) => (
							<FormItem className="sm:col-span-2">
								<FormLabel>Email</FormLabel>
								<FormControl>
									<Input type="email" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>
				<PanelFooter hint="Changing your email may require verifying it.">
					<Button type="submit" size="xs" isLoading={isPending}>
						Save
					</Button>
				</PanelFooter>
			</form>
		</Form>
	);
}

function PasswordForm() {
	const { mutateAsync, isPending } = api.user.update.useMutation();

	const form = useForm({
		defaultValues: { currentPassword: "", password: "" },
		resolver: zodResolver(
			z.object({
				currentPassword: z.string().min(1, "Current password is required"),
				password: z
					.string()
					.regex(STRONG_PASSWORD_REGEX, STRONG_PASSWORD_MESSAGE),
			}),
		),
	});

	const onSubmit = form.handleSubmit(async (values) => {
		try {
			await mutateAsync(values);
			form.reset();
			toast.success("Password updated");
		} catch (error) {
			toast.error("Error updating the password", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
	});

	return (
		<Form {...form}>
			<form onSubmit={onSubmit} className={panel}>
				<div className="grid gap-4 p-4 sm:grid-cols-2">
					<FormField
						control={form.control}
						name="currentPassword"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Current password</FormLabel>
								<FormControl>
									<Input
										type="password"
										autoComplete="current-password"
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
								<FormLabel>New password</FormLabel>
								<FormControl>
									<Input
										type="password"
										autoComplete="new-password"
										{...field}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>
				<PanelFooter hint="Other sessions stay signed in.">
					<Button type="submit" size="xs" isLoading={isPending}>
						Update password
					</Button>
				</PanelFooter>
			</form>
		</Form>
	);
}

function SecurityPanel({ isCloud }: { isCloud: boolean }) {
	const utils = api.useUtils();
	const { data } = api.user.get.useQuery();
	const { mutateAsync, isPending } = api.user.update.useMutation();
	const twoFactor = !!data?.user.twoFactorEnabled;

	return (
		<div className={cn(panel, "divide-y divide-border")}>
			<Row
				title="Two-factor authentication"
				description="Require a code from an authenticator app when you sign in."
				status={
					<StatusPill tone={twoFactor ? "success" : "muted"}>
						{twoFactor ? "Enabled" : "Disabled"}
					</StatusPill>
				}
			>
				{twoFactor ? <Configure2FA /> : <Enable2FA />}
			</Row>
			<Row
				title="Passkeys"
				description="Sign in with Touch ID, Windows Hello or a security key."
			>
				<ManagePasskeys />
			</Row>
			{isCloud && (
				<Row
					title="Allow impersonation"
					description="Let Dokploy Cloud support temporarily access your account to troubleshoot issues."
				>
					<Switch
						checked={!!data?.user.allowImpersonation}
						disabled={isPending}
						onCheckedChange={async (allowImpersonation) => {
							try {
								await mutateAsync({ allowImpersonation });
								await utils.user.get.invalidate();
							} catch (error) {
								toast.error("Error updating impersonation", {
									description:
										error instanceof Error ? error.message : undefined,
								});
							}
						}}
					/>
				</Row>
			)}
		</div>
	);
}

function ApiKeysPanel() {
	const utils = api.useUtils();
	const { data } = api.user.get.useQuery();
	const { mutateAsync, isPending } = api.user.deleteApiKey.useMutation();
	const keys = data?.user.apiKeys ?? [];

	return (
		<div className={panel}>
			{keys.length === 0 ? (
				<p className="m-0 px-4 py-6 text-center text-sm text-muted-foreground">
					No API keys yet.
				</p>
			) : (
				<ul className="divide-y divide-border">
					{keys.map((key) => (
						<li
							key={key.id}
							className="flex items-center justify-between gap-4 px-4 py-3"
						>
							<div className="flex min-w-0 flex-col gap-0.5">
								<span className="flex items-center gap-2 font-medium text-sm">
									<span className="truncate">{key.name}</span>
									{key.prefix && (
										<span className="font-mono text-xs font-normal text-muted-foreground/70">
											{key.prefix}…
										</span>
									)}
									{key.access && (
										<StatusPill tone="muted">
											{key.access.type === "role"
												? key.access.role
												: API_KEY_ACCESS_LABELS[key.access.type]}
										</StatusPill>
									)}
								</span>
								<span className="text-xs text-muted-foreground">
									Created {formatDistanceToNow(new Date(key.createdAt))} ago
									{key.expiresAt &&
										` · expires in ${formatDistanceToNow(new Date(key.expiresAt))}`}
								</span>
							</div>
							<DialogAction
								title="Delete API key"
								description={`Delete "${key.name}"? Anything using it will stop working.`}
								type="destructive"
								onClick={async () => {
									try {
										await mutateAsync({ apiKeyId: key.id });
										await utils.user.get.invalidate();
										toast.success("API key deleted");
									} catch (error) {
										toast.error(
											error instanceof Error
												? error.message
												: "Error deleting API key",
										);
									}
								}}
							>
								<Button
									variant="ghost"
									size="icon-sm"
									className="text-muted-foreground hover:text-destructive"
									aria-label="Delete"
									disabled={isPending}
								>
									<Trash2 className="size-3.5" />
								</Button>
							</DialogAction>
						</li>
					))}
				</ul>
			)}
			<div className="flex items-center justify-between gap-4 border-border border-t px-4 py-2.5">
				<Link
					to="/swagger"
					target="_blank"
					className="text-xs text-muted-foreground/70 transition-colors hover:text-foreground"
				>
					API reference ↗
				</Link>
				<AddApiKey />
			</div>
		</div>
	);
}

function McpPanel() {
	const { data, refetch } = api.mcp.settings.useQuery();
	const { mutateAsync, isPending } = api.mcp.updateSettings.useMutation();

	if (!data) return null;

	const onToggle = async (enabled: boolean) => {
		try {
			await mutateAsync({ enabled });
			await refetch();
			toast.success(enabled ? "MCP enabled" : "MCP disabled");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error saving the MCP setting",
			);
		}
	};

	return (
		<div className={cn(panel, "divide-y divide-border")}>
			<Row
				title="Enable MCP"
				description="Applies to every user of this instance. Turning it off blocks every connected app."
			>
				<Switch
					aria-label="Enable MCP"
					checked={data.enabled}
					onCheckedChange={onToggle}
					disabled={isPending || (!data.url && !data.enabled)}
				/>
			</Row>
			{!data.url && (
				<p className="m-0 px-4 py-3 text-xs text-muted-foreground">
					Requires a domain with HTTPS.{" "}
					<Link
						to="/settings/$section"
						params={{ section: "server" }}
						className="text-foreground underline underline-offset-4"
					>
						Set it in Web Server
					</Link>
				</p>
			)}
			{data.enabled && data.url && (
				<div className="flex flex-col gap-2 p-4">
					<Label htmlFor="mcp-url">URL for your AI client</Label>
					<Input id="mcp-url" value={data.url} readOnly enableCopyButton />
				</div>
			)}
		</div>
	);
}

function ConnectedApps() {
	const { data: connections, refetch } = api.mcp.connections.useQuery();
	const { mutateAsync, isPending } = api.mcp.revokeConnection.useMutation();

	if (!connections?.length) return null;

	return (
		<Block
			title="Connected apps"
			description="AI clients that can act on Dokploy as you."
		>
			<ul className={cn(panel, "divide-y divide-border")}>
				{connections.map((connection) => {
					const name = connection.clientName || "Unnamed app";
					return (
						<li
							key={connection.id}
							className="flex items-center justify-between gap-4 px-4 py-3"
						>
							<div className="flex min-w-0 flex-col gap-0.5">
								<span className="truncate font-medium text-sm">{name}</span>
								<span className="text-xs text-muted-foreground">
									{connection.organizationName}
									{connection.createdAt &&
										` · connected ${formatDistanceToNow(new Date(connection.createdAt))} ago`}
								</span>
							</div>
							<DialogAction
								title="Disconnect app"
								description={`Disconnect "${name}" from ${connection.organizationName}? It loses access immediately.`}
								type="destructive"
								onClick={async () => {
									try {
										await mutateAsync({ id: connection.id });
										await refetch();
										toast.success("App disconnected");
									} catch (error) {
										toast.error(
											error instanceof Error
												? error.message
												: "Error disconnecting the app",
										);
									}
								}}
							>
								<Button variant="outline" size="sm" disabled={isPending}>
									Disconnect
								</Button>
							</DialogAction>
						</li>
					);
				})}
			</ul>
		</Block>
	);
}

const panel = "overflow-hidden rounded-lg border border-border";

function Block({
	title,
	description,
	children,
}: {
	title: string;
	description: string;
	children: ReactNode;
}) {
	return (
		<section className="grid gap-3 border-border border-b py-6 last:border-b-0 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8">
			<div className="flex flex-col gap-1">
				<h3 className="m-0 font-medium text-sm">{title}</h3>
				<p className="m-0 text-xs text-muted-foreground leading-normal">
					{description}
				</p>
			</div>
			<div className="min-w-0">{children}</div>
		</section>
	);
}

function PanelFooter({
	hint,
	children,
}: {
	hint: string;
	children: ReactNode;
}) {
	return (
		<div className="flex items-center justify-between gap-4 border-border border-t px-4 py-2.5">
			<span className="text-xs text-muted-foreground/70">{hint}</span>
			{children}
		</div>
	);
}

function Row({
	title,
	description,
	status,
	children,
}: {
	title: string;
	description: string;
	status?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
			<div className="flex min-w-0 flex-col gap-0.5">
				<div className="flex items-center gap-2">
					<span className="font-medium text-sm">{title}</span>
					{status}
				</div>
				<span className="text-xs text-muted-foreground">{description}</span>
			</div>
			<div className="shrink-0">{children}</div>
		</div>
	);
}
