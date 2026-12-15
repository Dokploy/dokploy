import {
	STRONG_PASSWORD_MESSAGE,
	STRONG_PASSWORD_REGEX,
} from "@dokploy/server/utils/password-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import { format, formatDistanceToNow } from "date-fns";
import { Pencil } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AddApiKey } from "~/components/dashboard/settings/api/add-api-key";
import { LinkingAccount } from "~/components/dashboard/settings/linking-account/linking-account";
import { TransferOwnership } from "~/components/dashboard/settings/ownership/transfer-ownership";
import { AvatarPicker } from "~/components/dashboard/settings/profile/avatar-picker";
import { Configure2FA } from "~/components/dashboard/settings/profile/configure-2fa";
import { DeleteAccount } from "~/components/dashboard/settings/profile/delete-account";
import { Enable2FA } from "~/components/dashboard/settings/profile/enable-2fa";
import { ManagePasskeys } from "~/components/dashboard/settings/profile/manage-passkeys";
import { DialogAction } from "~/components/shared/dialog-action";
import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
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
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { Switch } from "~/components/ui/switch";
import { isSolidColorAvatar } from "~/lib/avatar-utils";
import { cn, getFallbackAvatarInitials } from "~/lib/utils";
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
					<ClassicPanel>
						<LinkingAccount />
					</ClassicPanel>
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
			{data.isInstanceOwner && (
				<Block
					title="Ownership"
					description="Hand this instance and the organizations you own to another user."
				>
					<ClassicPanel>
						<TransferOwnership />
					</ClassicPanel>
				</Block>
			)}
			{isCloud && data.role === "owner" && (
				<Block
					title="Danger zone"
					description="Irreversible actions on your account."
				>
					<ClassicPanel danger>
						<DeleteAccount />
					</ClassicPanel>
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
		<div className="relative mb-2 overflow-hidden rounded-2xl border border-v2-border bg-v2-surface">
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--v2-text)_9%,transparent),transparent_55%)]"
			/>
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 opacity-[0.35] [background-image:linear-gradient(var(--v2-line)_1px,transparent_1px),linear-gradient(90deg,var(--v2-line)_1px,transparent_1px)] [background-size:28px_28px] [mask-image:linear-gradient(90deg,transparent,black_60%)]"
			/>
			<div className="relative flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:p-8">
				<Popover>
					<PopoverTrigger asChild>
						<button
							type="button"
							aria-label="Change avatar"
							disabled={isPending}
							className="group relative size-20 shrink-0 rounded-full ring-1 ring-v2-border-strong ring-offset-4 ring-offset-v2-surface transition hover:ring-v2-muted"
						>
							<UserAvatar
								image={user.image}
								name={name || user.email}
								className="size-20 text-xl"
							/>
							<span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition group-hover:opacity-100">
								<Pencil className="size-4" />
							</span>
						</button>
					</PopoverTrigger>
					<PopoverContent align="start" className="w-[352px] p-4">
						<p className="mb-3 text-[13px] text-v2-muted">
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

				<div className="flex min-w-0 flex-col gap-2">
					<h2 className="m-0 truncate font-medium text-[24px] leading-tight tracking-[-0.03em]">
						{name || "Unnamed"}
					</h2>
					<span className="truncate font-mono-v2 text-[13px] text-v2-muted">
						{user.email}
					</span>
					<div className="mt-1 flex flex-wrap gap-2">
						<Pill>{data.role}</Pill>
						<Pill tone={user.twoFactorEnabled ? "ok" : "muted"}>
							2FA {user.twoFactorEnabled ? "on" : "off"}
						</Pill>
						{data.createdAt && (
							<Pill>
								Member since {format(new Date(data.createdAt), "MMM yyyy")}
							</Pill>
						)}
					</div>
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
				<div className="grid gap-4 p-5 sm:grid-cols-2">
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
					<Button type="submit" size="sm" isLoading={isPending}>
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
				<div className="grid gap-4 p-5 sm:grid-cols-2">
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
					<Button type="submit" size="sm" isLoading={isPending}>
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
		<div className={cn(panel, "divide-y divide-v2-line")}>
			<Row
				title="Two-factor authentication"
				description="Require a code from an authenticator app when you sign in."
				status={
					<Pill tone={twoFactor ? "ok" : "muted"}>
						{twoFactor ? "Enabled" : "Disabled"}
					</Pill>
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
				<p className="m-0 px-5 py-8 text-center text-[13px] text-v2-muted">
					No API keys yet.
				</p>
			) : (
				<ul className="divide-y divide-v2-line">
					{keys.map((key) => (
						<li
							key={key.id}
							className="flex items-center justify-between gap-4 px-5 py-3.5"
						>
							<div className="flex min-w-0 flex-col gap-0.5">
								<span className="flex items-center gap-2 font-medium text-[14px]">
									<span className="truncate">{key.name}</span>
									{key.prefix && (
										<span className="font-mono-v2 text-[12px] text-v2-faint">
											{key.prefix}…
										</span>
									)}
								</span>
								<span className="text-[13px] text-v2-muted">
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
								<button
									type="button"
									disabled={isPending}
									className="text-[13px] text-v2-muted transition-colors hover:text-v2-err disabled:opacity-40"
								>
									Delete
								</button>
							</DialogAction>
						</li>
					))}
				</ul>
			)}
			<div className="flex items-center justify-between gap-4 border-v2-line border-t bg-v2-surface-2 px-5 py-3">
				<Link
					to="/swagger"
					target="_blank"
					className="text-[12px] text-v2-faint transition-colors hover:text-v2-text"
				>
					API reference ↗
				</Link>
				<AddApiKey />
			</div>
		</div>
	);
}

const panel =
	"overflow-hidden rounded-xl border border-v2-border bg-v2-surface";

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
		<section className="grid gap-4 border-v2-line border-b py-8 last:border-b-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
			<div className="flex flex-col gap-1">
				<h3 className="m-0 font-medium text-[15px] tracking-[-0.01em]">
					{title}
				</h3>
				<p className="m-0 text-[13px] text-v2-muted leading-[1.5]">
					{description}
				</p>
			</div>
			<div className="min-w-0">{children}</div>
		</section>
	);
}

// The reused classic component carries its own title, which the block heading already shows.
function ClassicPanel({
	children,
	danger,
}: {
	children: ReactNode;
	danger?: boolean;
}) {
	return (
		<div
			data-v2-solo=""
			className={cn(panel, "px-5 py-1", danger && "border-v2-err/40")}
		>
			{children}
		</div>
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
		<div className="flex items-center justify-between gap-4 border-v2-line border-t bg-v2-surface-2 px-5 py-3">
			<span className="text-[12px] text-v2-faint">{hint}</span>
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
		<div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
			<div className="flex min-w-0 flex-col gap-1">
				<div className="flex items-center gap-2">
					<span className="font-medium text-[14px]">{title}</span>
					{status}
				</div>
				<span className="text-[13px] text-v2-muted">{description}</span>
			</div>
			<div className="shrink-0">{children}</div>
		</div>
	);
}

function Pill({
	children,
	tone = "muted",
}: {
	children: ReactNode;
	tone?: "ok" | "muted";
}) {
	return (
		<span
			className={cn(
				"inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 font-mono-v2 text-[11px] uppercase tracking-[0.06em]",
				tone === "ok"
					? "border-v2-ok/30 bg-v2-ok/10 text-v2-ok"
					: "border-v2-border text-v2-muted",
			)}
		>
			<span
				className={cn(
					"size-1.5 rounded-full",
					tone === "ok" ? "bg-v2-ok" : "bg-v2-faint",
				)}
			/>
			{children}
		</span>
	);
}

function UserAvatar({
	image,
	name,
	className,
}: {
	image?: string | null;
	name: string;
	className?: string;
}) {
	return (
		<Avatar className={className}>
			{image && !isSolidColorAvatar(image) && (
				<AvatarImage src={image} alt="" className="object-cover" />
			)}
			<AvatarFallback
				style={{
					backgroundColor: isSolidColorAvatar(image)
						? (image ?? "")
						: undefined,
				}}
			>
				{isSolidColorAvatar(image) ? "" : getFallbackAvatarInitials(name)}
			</AvatarFallback>
		</Avatar>
	);
}
