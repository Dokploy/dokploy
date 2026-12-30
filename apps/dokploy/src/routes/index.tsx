import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	redirect,
	useNavigate,
} from "@tanstack/react-router";
import { ChevronRight, Fingerprint, LifeBuoy, LogIn } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import {
	AuthDivider,
	AuthError,
	OnboardingLayout,
} from "~/components/layouts/onboarding-layout";
import { SignInWithGithub } from "~/components/proprietary/auth/sign-in-with-github";
import { SignInWithGoogle } from "~/components/proprietary/auth/sign-in-with-google";
import { SignInWithSSO } from "~/components/proprietary/sso/sign-in-with-sso";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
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
import { Label } from "~/components/ui/label";
import { authClient } from "~/lib/auth-client";
import { getMcpResumeUrl } from "~/lib/mcp-oauth";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabelingPublic } from "~/utils/hooks/use-whitelabeling";

const LoginSchema = z.object({
	email: z.string().trim().email(),
	password: z.string().min(8),
});

const _TwoFactorSchema = z.object({
	code: z.string().min(6),
});

type LoginForm = z.infer<typeof LoginSchema>;

export const Route = createFileRoute("/")({
	validateSearch: (
		search: Record<string, unknown>,
	): { error?: string; mcp?: string } => ({
		error: typeof search.error === "string" ? search.error : undefined,
		mcp: typeof search.mcp === "string" ? search.mcp : undefined,
	}),
	beforeLoad: async ({ context }) => {
		const isCloud = await context.trpc.settings.isCloud.fetch();
		if (!isCloud && !(await context.trpc.settings.isAdminPresent.fetch())) {
			throw redirect({ to: "/register" });
		}
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (session) {
			throw redirect({ to: "/home" });
		}
		return { isCloud };
	},
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.whitelabeling.getPublic.prefetch(),
			context.trpc.sso.showSignInWithSSO.prefetch(),
			context.trpc.settings.demo.prefetch(),
		]);
		const enforceSSO = context.isCloud
			? false
			: await context.trpc.sso.enforceSSO.fetch().catch(() => false);
		return { IS_CLOUD: context.isCloud, enforceSSO };
	},
	component: Home,
});

function Home() {
	const { IS_CLOUD, enforceSSO } = Route.useLoaderData();
	const { error: queryError } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const queryClient = useQueryClient();
	const { config: whitelabeling } = useWhitelabelingPublic();
	const { data: showSignInWithSSO } = api.sso.showSignInWithSSO.useQuery();
	const [isLoginLoading, setIsLoginLoading] = useState(false);
	const [isPasskeyLoading, setIsPasskeyLoading] = useState(false);
	const [isTwoFactorLoading, setIsTwoFactorLoading] = useState(false);
	const [isBackupCodeLoading, setIsBackupCodeLoading] = useState(false);
	const [isTwoFactor, setIsTwoFactor] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [twoFactorCode, setTwoFactorCode] = useState("");
	const [twoFactorCaret, setTwoFactorCaret] = useState(0);
	// Clamped so a caret left over from before the code was cleared can't point past it.
	const twoFactorCursor = Math.min(twoFactorCaret, twoFactorCode.length);
	const [isBackupCodeModalOpen, setIsBackupCodeModalOpen] = useState(false);
	const [backupCode, setBackupCode] = useState("");
	const [showForgotPassword, setShowForgotPassword] = useState(false);

	const hasCustomPasswordReset = !IS_CLOUD && !!whitelabeling?.supportEmail;
	const { data: demo } = api.settings.demo.useQuery();
	const loginForm = useForm<LoginForm>({
		resolver: zodResolver(LoginSchema),
		defaultValues: {
			email: demo?.email ?? "",
			password: demo?.password ?? "",
		},
	});

	// What the last user saw is dropped here, once no page on screen uses it anymore.
	useEffect(() => {
		queryClient.removeQueries({ type: "inactive" });
	}, [queryClient]);

	useEffect(() => {
		if (demo?.email) {
			loginForm.reset({ email: demo.email, password: demo.password });
		}
	}, [demo, loginForm]);

	useEffect(() => {
		if (!queryError) return;

		const normalized = queryError.replace(/[+_]/g, " ").toLowerCase();

		setError(
			normalized.includes("account not linked")
				? "This account already exists but isn't linked to that sign-in provider yet. Contact your administrator to link it."
				: normalized.includes("account deactivated")
					? "Your account was deactivated after 6 months without an active plan. Contact sales at https://dokploy.com/contact to reactivate it."
					: normalized.includes("access denied")
						? "Access was denied by the identity provider."
						: "We couldn't complete sign-in. Please try again or contact your administrator.",
		);

		navigate({
			search: (prev) => ({ ...prev, error: undefined }),
			replace: true,
		});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [queryError]);

	const goToDashboard = async () => {
		const resumeUrl = getMcpResumeUrl();
		if (resumeUrl) {
			window.location.assign(resumeUrl);
			return;
		}
		await queryClient.invalidateQueries({ refetchType: "none" });
		await navigate({ to: "/home" });
	};

	const onSubmit = async (values: LoginForm) => {
		setIsLoginLoading(true);
		try {
			const { data, error } = await authClient.signIn.email({
				email: values.email,
				password: values.password,
			});

			if (error) {
				const isEmailNotVerified =
					error.code === "EMAIL_NOT_VERIFIED" ||
					error.message?.toLowerCase().includes("email not verified");
				if (isEmailNotVerified) {
					const msg =
						"Your email is not verified. We've sent a new verification link to your email.";
					toast.info(msg);
					setError(msg);
					return;
				}
				toast.error(error.message);
				setError(error.message || "An error occurred while logging in");
				return;
			}

			if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
				setTwoFactorCode("");
				setIsTwoFactor(true);
				return;
			}

			toast.success("Logged in successfully");
			await goToDashboard();
		} catch {
			toast.error("An error occurred while logging in");
		} finally {
			setIsLoginLoading(false);
		}
	};
	const onPasskeySignIn = async () => {
		setIsPasskeyLoading(true);
		try {
			const { data, error } = await authClient.signIn.passkey();

			if (error) {
				const errorCode = "code" in error ? error.code : undefined;
				if (
					errorCode !== "AUTH_CANCELLED" &&
					errorCode !== "ERROR_CEREMONY_ABORTED"
				) {
					toast.error(error.message || "Failed to sign in with passkey");
					setError(error.message || "Failed to sign in with passkey");
				}
				return;
			}

			if (data) {
				toast.success("Logged in successfully");
				await goToDashboard();
			}
		} catch {
			toast.error("An error occurred while signing in with passkey");
		} finally {
			setIsPasskeyLoading(false);
		}
	};

	const onTwoFactorSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (twoFactorCode.length !== 6) {
			toast.error("Please enter a valid 6-digit code");
			return;
		}
		await verifyTwoFactorCode(twoFactorCode);
	};

	const verifyTwoFactorCode = async (code: string) => {
		if (isTwoFactorLoading) return;

		setIsTwoFactorLoading(true);
		try {
			const { error } = await authClient.twoFactor.verifyTotp({ code });

			if (error) {
				toast.error(error.message);
				setError(error.message || "An error occurred while verifying 2FA code");
				return;
			}

			toast.success("Logged in successfully");
			await goToDashboard();
		} catch {
			toast.error("An error occurred while verifying 2FA code");
		} finally {
			setIsTwoFactorLoading(false);
		}
	};

	const onBackupCodeSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (backupCode.length < 8) {
			toast.error("Please enter a valid backup code");
			return;
		}

		setIsBackupCodeLoading(true);
		try {
			const { error } = await authClient.twoFactor.verifyBackupCode({
				code: backupCode.trim(),
			});

			if (error) {
				toast.error(error.message);
				setError(
					error.message || "An error occurred while verifying backup code",
				);
				return;
			}

			toast.success("Logged in successfully");
			await goToDashboard();
		} catch {
			toast.error("An error occurred while verifying backup code");
		} finally {
			setIsBackupCodeLoading(false);
		}
	};

	const resetPasswordAction = IS_CLOUD ? (
		<Link to="/send-reset-password">Forgot password?</Link>
	) : hasCustomPasswordReset && !isTwoFactor ? (
		showForgotPassword ? null : (
			<button type="button" onClick={() => setShowForgotPassword(true)}>
				Forgot password?
			</button>
		)
	) : !hasCustomPasswordReset ? (
		<a
			href="https://docs.dokploy.com/docs/core/reset-password"
			target="_blank"
			rel="noreferrer"
		>
			Forgot password?
		</a>
	) : null;

	const providerCount = 1 + (showSignInWithSSO ? 1 : 0) + (IS_CLOUD ? 2 : 0);
	const providerDisplay =
		providerCount === 1 ? "full" : providerCount === 2 ? "short" : "icon";

	const loginContent = (openSSO?: () => void) => (
		<div className="flex flex-col gap-5">
			<Form {...loginForm}>
				<form
					method="post"
					onSubmit={loginForm.handleSubmit(onSubmit)}
					className="flex flex-col gap-4"
					id="login-form"
				>
					<FormField
						control={loginForm.control}
						name="email"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Email</FormLabel>
								<FormControl>
									<Input
										placeholder="you@example.com"
										autoComplete="email"
										{...field}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={loginForm.control}
						name="password"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Password</FormLabel>
								<FormControl>
									<Input
										type="password"
										placeholder="************"
										autoComplete="current-password"
										{...field}
									/>
								</FormControl>
								<FormMessage />
								{!demo && resetPasswordAction && (
									<div className="flex justify-end text-[13px] text-muted-foreground [&>*]:transition-colors [&>*]:hover:text-foreground">
										{resetPasswordAction}
									</div>
								)}
							</FormItem>
						)}
					/>
					<Button className="w-full" type="submit" isLoading={isLoginLoading}>
						Continue
						<ChevronRight />
					</Button>
				</form>
			</Form>
			{!demo && (
				<>
					<AuthDivider />
					<div
						className={cn(
							"grid gap-2",
							providerCount === 2 && "grid-cols-2",
							providerCount === 3 && "grid-cols-3",
							providerCount === 4 && "grid-cols-4",
						)}
					>
						{IS_CLOUD && <SignInWithGithub display={providerDisplay} />}
						{IS_CLOUD && <SignInWithGoogle display={providerDisplay} />}
						{openSSO && (
							<Button
								variant="outline"
								className="w-full"
								type="button"
								aria-label="Sign in with SSO"
								title={providerDisplay === "icon" ? "SSO" : undefined}
								onClick={openSSO}
							>
								<LogIn className="size-[18px]" />
								{providerDisplay !== "icon" && "SSO"}
							</Button>
						)}
						<Button
							variant="outline"
							className="w-full"
							type="button"
							aria-label="Sign in with passkey"
							title={providerDisplay === "icon" ? "Passkey" : undefined}
							onClick={onPasskeySignIn}
							isLoading={isPasskeyLoading}
						>
							<Fingerprint className="size-[18px]" />
							{providerDisplay === "full" && "Sign in with passkey"}
							{providerDisplay === "short" && "Passkey"}
						</Button>
					</div>
				</>
			)}
		</div>
	);

	const forgotPasswordContent = (
		<div className="flex flex-col gap-4">
			<p className="whitespace-pre-line text-sm text-muted-foreground">
				{whitelabeling?.passwordResetGuide ||
					"To reset your password, please contact your administrator. They will help you regain access to your account."}
			</p>
			<Button className="w-full" asChild>
				<a href={`mailto:${whitelabeling?.supportEmail}`}>
					<LifeBuoy />
					Get Support
				</a>
			</Button>
		</div>
	);

	return (
		<OnboardingLayout
			title={
				isTwoFactor
					? "Two-factor authentication"
					: showForgotPassword
						? "Reset your password"
						: "Sign in"
			}
			description={
				isTwoFactor
					? "Enter the 6-digit code from your authenticator app."
					: demo?.email
						? "This is the Dokploy demo. The login is already filled in, just press Continue."
						: undefined
			}
			footer={
				isTwoFactor || demo ? undefined : IS_CLOUD ? (
					<span>
						No account? <Link to="/register">Create one</Link>
					</span>
				) : showForgotPassword ? (
					<button type="button" onClick={() => setShowForgotPassword(false)}>
						Back to sign in
					</button>
				) : undefined
			}
		>
			{error && <AuthError>{error}</AuthError>}
			{!isTwoFactor ? (
				showForgotPassword ? (
					forgotPasswordContent
				) : enforceSSO ? (
					<SignInWithSSO enforce />
				) : showSignInWithSSO ? (
					<SignInWithSSO>{(openSSO) => loginContent(openSSO)}</SignInWithSSO>
				) : (
					loginContent()
				)
			) : (
				<>
					<form
						method="post"
						onSubmit={onTwoFactorSubmit}
						className="flex flex-col gap-5"
						id="two-factor-form"
						autoComplete="on"
					>
						<div className="flex flex-col gap-2">
							<Label htmlFor="totp-code" className="sr-only">
								2FA Code
							</Label>
							{/* Visible input so password managers can autofill it */}
							<div className="group relative isolate mx-auto w-60">
								<Input
									id="totp-code"
									name="totp"
									value={twoFactorCode}
									onChange={(e) => {
										const code = e.target.value.replace(/\D/g, "");
										setTwoFactorCode(code);
										setTwoFactorCaret(e.target.selectionStart ?? code.length);
										if (code.length === 6) verifyTwoFactorCode(code);
									}}
									onSelect={(e) =>
										setTwoFactorCaret(e.currentTarget.selectionStart ?? 0)
									}
									autoComplete="one-time-code"
									inputMode="numeric"
									maxLength={6}
									readOnly={isTwoFactorLoading}
									autoFocus
									className={cn(
										"h-10 border-0 bg-transparent! py-0 pr-0 pl-[calc((2.5rem_-_1ch)/2)] font-mono text-base tracking-[calc(2.5rem_-_1ch)] shadow-none! focus-visible:ring-0 md:text-base",
										twoFactorCursor === 6 && "caret-transparent",
									)}
								/>
								<div
									aria-hidden
									className="pointer-events-none absolute inset-y-0 left-0 -z-10 flex"
								>
									{[0, 1, 2, 3, 4, 5].map((slot) => (
										<div
											key={slot}
											data-active={slot === Math.min(twoFactorCursor, 5)}
											className="relative size-10 border-y border-r border-input bg-background first:rounded-l-lg first:border-l last:rounded-r-lg group-focus-within:data-[active=true]:z-10 group-focus-within:data-[active=true]:border-muted-foreground group-focus-within:data-[active=true]:ring-3 group-focus-within:data-[active=true]:ring-foreground/10"
										/>
									))}
								</div>
							</div>
							<button
								type="button"
								onClick={() => setIsBackupCodeModalOpen(true)}
								className="self-center text-[13px] text-muted-foreground hover:text-foreground"
							>
								Use a backup code instead
							</button>
						</div>
						<Button
							className="w-full"
							type="submit"
							isLoading={isTwoFactorLoading}
						>
							Verify
						</Button>
						<button
							type="button"
							onClick={() => {
								setIsTwoFactor(false);
								setTwoFactorCode("");
							}}
							className="self-center text-[13px] text-muted-foreground hover:text-foreground"
						>
							Use a different account
						</button>
					</form>
					<Dialog
						open={isBackupCodeModalOpen}
						onOpenChange={setIsBackupCodeModalOpen}
					>
						<DialogContent className="sm:max-w-sm">
							<DialogHeader>
								<DialogTitle>Use a backup code</DialogTitle>
							</DialogHeader>
							<form
								method="post"
								onSubmit={onBackupCodeSubmit}
								className="flex flex-col gap-4"
							>
								<div className="flex flex-col gap-2">
									<Label htmlFor="backup-code">Backup code</Label>
									<Input
										id="backup-code"
										value={backupCode}
										onChange={(e) => setBackupCode(e.target.value)}
										placeholder="xxxxx-xxxxx"
										className="font-mono"
										autoFocus
									/>
									<p className="text-xs text-muted-foreground">
										One of the codes you saved when you set up 2FA.
									</p>
								</div>
								<div className="flex justify-end gap-2">
									<Button
										variant="secondary"
										type="button"
										onClick={() => {
											setIsBackupCodeModalOpen(false);
											setBackupCode("");
										}}
									>
										Cancel
									</Button>
									<Button type="submit" isLoading={isBackupCodeLoading}>
										Verify
									</Button>
								</div>
							</form>
						</DialogContent>
					</Dialog>
				</>
			)}
		</OnboardingLayout>
	);
}
