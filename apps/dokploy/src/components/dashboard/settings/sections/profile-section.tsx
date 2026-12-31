import {
	STRONG_PASSWORD_MESSAGE,
	STRONG_PASSWORD_REGEX,
} from "@dokploy/server/utils/password-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import { format, formatDistanceToNow } from "date-fns";
import { Trash2, TriangleAlert } from "lucide-react";
import { useEffect } from "react";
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
import {
	CardFooterRow,
	SettingRow,
	StackedCard,
} from "~/components/shared/stacked-card";
import { UserAvatar } from "~/components/shared/user-avatar";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { Switch } from "~/components/ui/switch";
import { isSolidColorAvatar } from "~/lib/avatar-utils";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

export function ProfileSection() {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data } = api.user.get.useQuery();
	const { data: hasPassword } = api.user.hasPassword.useQuery();

	if (!data) return null;

	return (
		<div className="flex flex-col gap-4">
			<StackedCard title="Your account" className="p-0">
				<AvatarRow />
				<DetailsForm />
			</StackedCard>
			{hasPassword && (
				<StackedCard title="Password" className="p-0">
					<PasswordForm />
				</StackedCard>
			)}
			<StackedCard title="Security" className="p-0">
				<SecurityRows isCloud={!!isCloud} />
			</StackedCard>
			{isCloud && (
				<StackedCard title="Connected accounts" className="p-0">
					<LinkingAccount />
				</StackedCard>
			)}
			{permissions?.api.read && (
				<StackedCard
					title="API keys"
					description="Tokens for the Dokploy API and CLI. Treat them like passwords."
					action={<AddApiKey />}
					className="p-0"
				>
					<ApiKeys />
				</StackedCard>
			)}
			{permissions?.api.read && (
				<McpBlock canToggle={isCloud === false && data.isInstanceOwner} />
			)}
			<ConnectedApps />
			{data.isInstanceOwner && (
				<StackedCard
					title="Ownership"
					description="Hand this instance and the organizations you own to another user."
					className="p-0"
				>
					<TransferOwnership />
				</StackedCard>
			)}
			{isCloud && data.role === "owner" && (
				<StackedCard title="Danger zone" className="p-0">
					<DeleteAccount />
				</StackedCard>
			)}
		</div>
	);
}

function AvatarRow() {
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

	const avatar = (
		<UserAvatar
			image={user.image}
			name={name || user.email}
			className="size-12 shrink-0 text-base"
		/>
	);

	return (
		<SettingRow
			title="Avatar"
			description={
				data.createdAt
					? `Member since ${format(new Date(data.createdAt), "MMM yyyy")}`
					: undefined
			}
			status={
				<StatusPill tone="muted">
					<span className="capitalize">{data.role}</span>
				</StatusPill>
			}
		>
			<div className={cn(CONTROL, "flex items-center gap-3")}>
				{user.image && !isSolidColorAvatar(user.image) ? (
					<Dialog>
						<DialogTrigger asChild>
							<button
								type="button"
								aria-label="View avatar"
								className="shrink-0 cursor-zoom-in rounded-full ring-1 ring-border outline-none transition hover:ring-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
							>
								{avatar}
							</button>
						</DialogTrigger>
						<DialogContent
							aria-describedby={undefined}
							className="w-auto justify-items-center p-10"
						>
							<DialogTitle className="sr-only">Avatar</DialogTitle>
							<UserAvatar
								image={user.image}
								name={name || user.email}
								className="size-64 text-6xl"
							/>
						</DialogContent>
					</Dialog>
				) : (
					avatar
				)}
				<Popover>
					<PopoverTrigger asChild>
						<Button
							variant="secondary"
							className="h-10 flex-1"
							disabled={isPending}
						>
							Change avatar
						</Button>
					</PopoverTrigger>
					<PopoverContent align="end" className="w-[352px] p-4">
						<p className="mb-3 text-[14px] text-muted-foreground">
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
			</div>
		</SettingRow>
	);
}

const CONTROL = "w-full lg:w-[380px] lg:flex-none";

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
			<form onSubmit={onSubmit}>
				<SettingRow
					title="Name"
					description="How you appear to the rest of your organization."
				>
					<div className={cn(CONTROL, "grid grid-cols-2 gap-2")}>
						<FormField
							control={form.control}
							name="firstName"
							render={({ field }) => (
								<FormItem>
									<FormControl>
										<Input
											aria-label="First name"
											placeholder="First name"
											{...field}
										/>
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
									<FormControl>
										<Input
											aria-label="Last name"
											placeholder="Last name"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</div>
				</SettingRow>
				<SettingRow
					title="Email"
					description="Changing your email may require verifying it."
				>
					<FormField
						control={form.control}
						name="email"
						render={({ field }) => (
							<FormItem className={CONTROL}>
								<FormControl>
									<Input aria-label="Email" type="email" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</SettingRow>
				<CardFooterRow>
					<Button type="submit" size="sm" isLoading={isPending}>
						Save
					</Button>
				</CardFooterRow>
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
			<form onSubmit={onSubmit}>
				<SettingRow title="Current password">
					<FormField
						control={form.control}
						name="currentPassword"
						render={({ field }) => (
							<FormItem className={CONTROL}>
								<FormControl>
									<Input
										aria-label="Current password"
										type="password"
										autoComplete="current-password"
										{...field}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</SettingRow>
				<SettingRow
					title="New password"
					description="At least 8 characters with upper and lower case letters, a number and a symbol."
				>
					<FormField
						control={form.control}
						name="password"
						render={({ field }) => (
							<FormItem className={CONTROL}>
								<FormControl>
									<Input
										aria-label="New password"
										type="password"
										autoComplete="new-password"
										{...field}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</SettingRow>
				<CardFooterRow hint="Other sessions stay signed in.">
					<Button type="submit" size="sm" isLoading={isPending}>
						Update password
					</Button>
				</CardFooterRow>
			</form>
		</Form>
	);
}

function SecurityRows({ isCloud }: { isCloud: boolean }) {
	const utils = api.useUtils();
	const { data } = api.user.get.useQuery();
	const { mutateAsync, isPending } = api.user.update.useMutation();
	const twoFactor = !!data?.user.twoFactorEnabled;

	return (
		<>
			<SettingRow
				title="Two-factor authentication"
				status={
					<StatusPill tone={twoFactor ? "success" : "muted"}>
						{twoFactor ? "Enabled" : "Disabled"}
					</StatusPill>
				}
			>
				{twoFactor ? <Configure2FA /> : <Enable2FA />}
			</SettingRow>
			<SettingRow
				title="Passkeys"
				description="Sign in with Touch ID, Windows Hello or a security key."
			>
				<ManagePasskeys />
			</SettingRow>
			{isCloud && (
				<SettingRow
					title="Allow impersonation"
					description="Let Dokploy support temporarily access your account."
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
				</SettingRow>
			)}
		</>
	);
}

function ApiKeys() {
	const utils = api.useUtils();
	const { data } = api.user.get.useQuery();
	const { mutateAsync, isPending } = api.user.deleteApiKey.useMutation();
	const keys = data?.user.apiKeys ?? [];

	return (
		<>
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
									{!key.hasOrganization && (
										<span className="flex items-center gap-1 rounded-sm bg-destructive/10 px-1.5 py-0.5 text-xs font-normal text-destructive">
											<TriangleAlert className="size-3" />
											Not usable
										</span>
									)}
								</span>
								<span className="text-xs text-muted-foreground">
									Created {formatDistanceToNow(new Date(key.createdAt))} ago
									{key.expiresAt &&
										` · expires in ${formatDistanceToNow(new Date(key.expiresAt))}`}
								</span>
								{!key.hasOrganization && (
									<span className="text-xs text-muted-foreground">
										This key is not linked to an organization, so every request
										with it is rejected. Delete it and create a new one.
									</span>
								)}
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
			<CardFooterRow
				hint={
					<Link
						to="/swagger"
						target="_blank"
						className="transition-colors hover:text-foreground"
					>
						API reference ↗
					</Link>
				}
			>
				{null}
			</CardFooterRow>
		</>
	);
}

function McpBlock({ canToggle }: { canToggle: boolean }) {
	const { data, refetch } = api.mcp.settings.useQuery();
	const { mutateAsync, isPending } = api.mcp.updateSettings.useMutation();

	const url = data?.enabled ? data.url : null;

	if (!data || (!canToggle && !url)) return null;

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
		<StackedCard
			title="MCP"
			description="Let AI clients like Claude or Cursor manage your services."
			className="p-0"
		>
			{canToggle && (
				<SettingRow
					title="Enable MCP"
					description="Applies to every user of this instance."
				>
					<Switch
						aria-label="Enable MCP"
						checked={data.enabled}
						onCheckedChange={onToggle}
						disabled={isPending || (!data.url && !data.enabled)}
					/>
				</SettingRow>
			)}
			{canToggle && !data.url && (
				<p className="px-4 py-3 text-xs text-muted-foreground">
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
			{url && (
				<SettingRow title="URL for your AI client">
					<div className={CONTROL}>
						<Input
							aria-label="URL for your AI client"
							value={url}
							readOnly
							enableCopyButton
						/>
					</div>
				</SettingRow>
			)}
		</StackedCard>
	);
}

function ConnectedApps() {
	const { data: connections, refetch } = api.mcp.connections.useQuery();
	const { mutateAsync, isPending } = api.mcp.revokeConnection.useMutation();

	if (!connections?.length) return null;

	return (
		<StackedCard
			title="Connected apps"
			description="AI clients that can act on Dokploy as you."
			className="p-0"
		>
			<ul className="divide-y divide-border">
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
		</StackedCard>
	);
}
