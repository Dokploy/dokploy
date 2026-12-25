import {
	STRONG_PASSWORD_MESSAGE,
	STRONG_PASSWORD_REGEX,
} from "@dokploy/server/utils/password-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus, Send } from "lucide-react";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { InvitationLinkDialog } from "./invitation-link-dialog";

const addInvitation = z
	.object({
		mode: z.enum(["invitation", "credentials"]),
		email: z
			.string()
			.trim()
			.min(1, "Email is required")
			.email({ message: "Invalid email" }),
		role: z.string().min(1, "Role is required"),
		notificationId: z.string().optional(),
		password: z.string().optional(),
		confirmPassword: z.string().optional(),
	})
	.superRefine((value, ctx) => {
		if (value.mode !== "credentials") {
			return;
		}

		if (!value.password) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Password is required",
				path: ["password"],
			});
		} else if (!STRONG_PASSWORD_REGEX.test(value.password)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: STRONG_PASSWORD_MESSAGE,
				path: ["password"],
			});
		}

		if (!value.confirmPassword) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Confirm password is required",
				path: ["confirmPassword"],
			});
		} else if (value.confirmPassword.length < 8) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Password must be at least 8 characters",
				path: ["confirmPassword"],
			});
		}

		if (
			value.password &&
			value.confirmPassword &&
			value.password !== value.confirmPassword
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "Passwords do not match",
				path: ["confirmPassword"],
			});
		}
	});

type AddInvitation = z.infer<typeof addInvitation>;

export const AddInvitation = () => {
	const [open, setOpen] = useState(false);
	const utils = api.useUtils();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: emailProviders } =
		api.notification.getEmailProviders.useQuery();
	const { mutateAsync: inviteMember, isPending: isInviting } =
		api.organization.inviteMember.useMutation();
	const { mutateAsync: sendInvitation } = api.user.sendInvitation.useMutation();
	const { mutateAsync: createUserWithCredentials, isPending: isCreating } =
		api.user.createUserWithCredentials.useMutation();
	const { data: customRoles } = api.customRole.all.useQuery();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const [error, setError] = useState<string | null>(null);
	const [newInvitation, setNewInvitation] = useState<{
		id: string;
		email: string;
	} | null>(null);
	const [linkOpen, setLinkOpen] = useState(false);

	const form = useForm<AddInvitation>({
		defaultValues: {
			mode: "invitation",
			email: "",
			role: "member",
			notificationId: "",
			password: "",
			confirmPassword: "",
		},
		resolver: zodResolver(addInvitation),
	});

	const mode = form.watch("mode");

	useEffect(() => {
		if (!open) {
			form.reset();
			setError(null);
		}
	}, [open, form, form.reset]);

	useEffect(() => {
		if (isCloud && form.getValues("mode") === "credentials") {
			form.setValue("mode", "invitation");
		}
	}, [form, isCloud]);

	useEffect(() => {
		if (
			activeOrganization?.defaultRole &&
			activeOrganization.defaultRole !== "owner" &&
			!form.formState.dirtyFields.role
		) {
			form.setValue("role", activeOrganization.defaultRole);
		}
	}, [form, activeOrganization?.defaultRole]);

	const showInvitationLink = (created: { id: string; email: string }) => {
		setNewInvitation(created);
		setLinkOpen(true);
	};

	const onSubmit = async (data: AddInvitation) => {
		setError(null);

		try {
			if (data.mode === "credentials") {
				await createUserWithCredentials({
					email: data.email.toLowerCase(),
					password: data.password!,
					role: data.role,
				});
				toast.success("User created with initial credentials");
				setOpen(false);
			} else {
				const result = await inviteMember({
					email: data.email.toLowerCase(),
					role: data.role,
				});

				if (!isCloud && data.notificationId) {
					await sendInvitation({
						invitationId: result!.id,
						notificationId: data.notificationId || "",
					})
						.then(() => {
							toast.success("Invitation created and email sent");
						})
						.catch((error: any) => {
							toast.error(error.message);
							showInvitationLink(result!);
						});
				} else {
					toast.success("Invitation created");
					if (!isCloud && result) {
						showInvitationLink(result);
					}
				}

				setOpen(false);
			}
		} catch (error) {
			const message =
				error instanceof Error ? error.message : "Failed to create user";
			setError(message);
			toast.error(message);
		} finally {
			await Promise.all([
				utils.organization.allInvitations.invalidate(),
				utils.user.all.invalidate(),
			]);
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button size="xs">
					<Plus className="size-3.5" />
					Invite member
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Invite member</DialogTitle>
				</DialogHeader>

				<Form {...form}>
					<form
						id="hook-form-add-invitation"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						{!isCloud && (
							<FormField
								control={form.control}
								name="mode"
								render={({ field }) => (
									<FormItem>
										<div className="inline-flex w-fit gap-0.5 rounded-lg border border-border p-0.5">
											{(
												[
													["invitation", "Invitation link"],
													["credentials", "Initial password"],
												] as const
											).map(([value, label]) => (
												<button
													key={value}
													type="button"
													onClick={() => field.onChange(value)}
													className={cn(
														"flex h-7 items-center rounded-md px-3 text-sm transition-colors",
														field.value === value
															? "bg-foreground/10 font-medium text-foreground ring-1 ring-muted-foreground/30"
															: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
													)}
												>
													{label}
												</button>
											))}
										</div>
									</FormItem>
								)}
							/>
						)}

						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="email"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Email</FormLabel>
										<FormControl>
											<Input placeholder="name@company.com" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="role"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Role</FormLabel>
										<Select onValueChange={field.onChange} value={field.value}>
											<FormControl>
												<SelectTrigger>
													<SelectValue placeholder="Select a role" />
												</SelectTrigger>
											</FormControl>
											<SelectContent>
												<SelectItem value="member">Member</SelectItem>
												<SelectItem value="admin">Admin</SelectItem>
												{customRoles?.map((role) => (
													<SelectItem key={role.role} value={role.role}>
														{role.role}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						{!isCloud && mode === "invitation" && (
							<FormField
								control={form.control}
								name="notificationId"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Send by email</FormLabel>
										<Select onValueChange={field.onChange} value={field.value}>
											<FormControl>
												<SelectTrigger>
													<SelectValue placeholder="Don't send, I'll share the link" />
												</SelectTrigger>
											</FormControl>
											<SelectContent>
												{emailProviders?.map((provider) => (
													<SelectItem
														key={provider.notificationId}
														value={provider.notificationId}
													>
														{provider.name}
													</SelectItem>
												))}
												<SelectItem value="none" disabled>
													None
												</SelectItem>
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}

						{!isCloud && mode === "credentials" && (
							<div className="grid gap-4 sm:grid-cols-2">
								<FormField
									control={form.control}
									name="password"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Password</FormLabel>
											<FormControl>
												<Input type="password" {...field} />
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
								<FormField
									control={form.control}
									name="confirmPassword"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Confirm password</FormLabel>
											<FormControl>
												<Input type="password" {...field} />
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
								<p className="text-xs text-muted-foreground sm:col-span-2">
									They can sign in with this password right away.
								</p>
							</div>
						)}

						{error && <p className="app-error">{error}</p>}

						<DialogFooter>
							<Button
								variant="secondary"
								type="button"
								onClick={() => setOpen(false)}
							>
								Cancel
							</Button>
							<Button
								isLoading={isInviting || isCreating}
								form="hook-form-add-invitation"
								type="submit"
							>
								{mode === "credentials" ? <Plus /> : <Send />}
								{mode === "credentials" ? "Create user" : "Send invite"}
							</Button>
						</DialogFooter>
					</form>
				</Form>
			</DialogContent>
			{newInvitation && (
				<InvitationLinkDialog
					invitation={newInvitation}
					open={linkOpen}
					onOpenChange={setLinkOpen}
				/>
			)}
		</Dialog>
	);
};
