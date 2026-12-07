import {
	STRONG_PASSWORD_MESSAGE,
	STRONG_PASSWORD_REGEX,
} from "@dokploy/server/utils/password-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import {
	createFileRoute,
	Link,
	redirect,
	useNavigate,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import {
	OnboardingHeader,
	OnboardingLayout,
	OnboardingLinks,
	OnboardingPrompt,
} from "~/components/layouts/onboarding-layout";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import { CardContent } from "~/components/ui/card";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { pushToDataLayer } from "~/lib/analytics";
import { authClient } from "~/lib/auth-client";
import { api } from "~/utils/api";

const registerSchema = z
	.object({
		name: z.string().min(1, {
			message: "First name is required",
		}),
		lastName: z.string().min(1, {
			message: "Last name is required",
		}),
		email: z
			.string()
			.trim()
			.min(1, {
				message: "Email is required",
			})
			.email({
				message: "Email must be a valid email",
			}),
		password: z
			.string()
			.min(1, {
				message: "Password is required",
			})
			.regex(STRONG_PASSWORD_REGEX, STRONG_PASSWORD_MESSAGE),
		confirmPassword: z
			.string()
			.min(1, {
				message: "Password is required",
			})
			.refine(
				(confirmPassword) =>
					confirmPassword === "" || confirmPassword.length >= 8,
				{
					message: "Password must be at least 8 characters",
				},
			),
	})
	.refine((data) => data.password === data.confirmPassword, {
		message: "Passwords do not match",
		path: ["confirmPassword"],
	});

type Register = z.infer<typeof registerSchema>;

export const Route = createFileRoute("/invitation")({
	validateSearch: (search: Record<string, unknown>): { token?: string } => ({
		token: typeof search.token === "string" ? search.token : undefined,
	}),
	loaderDeps: ({ search }) => ({ token: search.token }),
	loader: async ({ context, deps: { token } }) => {
		await context.trpc.whitelabeling.getPublic.prefetch();
		if (!token) {
			throw redirect({ to: "/" });
		}
		const invitation = await context.trpc.user.getUserByToken
			.fetch({ token })
			.catch(() => null);
		if (
			!invitation ||
			(!invitation.userAlreadyExists && invitation.isExpired)
		) {
			throw redirect({ to: "/" });
		}
		const isCloud = await context.trpc.settings.isCloud.fetch();
		return {
			token,
			isCloud,
			userAlreadyExists: invitation.userAlreadyExists,
		};
	},
	component: InvitationPage,
});

function InvitationPage() {
	return (
		<OnboardingLayout>
			<Invitation />
		</OnboardingLayout>
	);
}

const Invitation = () => {
	const { token, isCloud, userAlreadyExists } = Route.useLoaderData();
	const navigate = useNavigate();
	const { data } = api.user.getUserByToken.useQuery(
		{
			token,
		},
		{
			enabled: !!token,
		},
	);

	const form = useForm<Register>({
		defaultValues: {
			name: "",
			lastName: "",
			email: "",
			password: "",
			confirmPassword: "",
		},
		resolver: zodResolver(registerSchema),
	});

	useEffect(() => {
		if (data?.email) {
			form.reset({
				email: data?.email || "",
				password: "",
				confirmPassword: "",
			});
		}
	}, [form, form.reset, form.formState.isSubmitSuccessful, data]);

	const onSubmit = async (values: Register) => {
		try {
			const { error } = await authClient.signUp.email({
				email: values.email,
				password: values.password,
				name: values.name,
				lastName: values.lastName,
				fetchOptions: {
					headers: {
						"x-dokploy-token": token,
					},
				},
			});

			if (error) {
				toast.error(error.message);
				return;
			}

			const _result = await authClient.organization.acceptInvitation({
				invitationId: token,
			});

			toast.success("Account created successfully");
			if (isCloud) {
				pushToDataLayer("sign_up", { method: "invitation" });
			}
			navigate({ to: "/dashboard/home" });
		} catch {
			toast.error("An error occurred while creating your account");
		}
	};

	return (
		<>
			<OnboardingHeader
				title="Invitation"
				description={
					userAlreadyExists
						? undefined
						: "Fill the form below to create your account"
				}
			/>
			{userAlreadyExists ? (
				<div className="flex flex-col gap-4">
					<AlertBlock type="success">
						<div className="flex flex-col gap-2">
							<span className="font-medium">Valid Invitation!</span>
							<span className="text-sm text-green-600 dark:text-green-400">
								We detected that you already have an account with this email.
								Please sign in to accept the invitation.
							</span>
						</div>
					</AlertBlock>

					<Button asChild variant="default" className="w-full">
						<Link to="/">Sign In</Link>
					</Button>
				</div>
			) : (
				<CardContent className="p-0">
					<Form {...form}>
						<form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
							<div className="grid grid-cols-2 gap-3">
								<FormField
									control={form.control}
									name="name"
									render={({ field }) => (
										<FormItem>
											<FormLabel>First Name</FormLabel>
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
											<FormLabel>Last Name</FormLabel>
											<FormControl>
												<Input placeholder="Doe" {...field} />
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
							</div>
							<FormField
								control={form.control}
								name="email"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Email</FormLabel>
										<FormControl>
											<Input disabled placeholder="Email" {...field} />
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
												type="password"
												placeholder="Password"
												{...field}
											/>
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
										<FormLabel>Confirm Password</FormLabel>
										<FormControl>
											<Input
												type="password"
												placeholder="Confirm Password"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<Button
								type="submit"
								isLoading={form.formState.isSubmitting}
								className="w-full"
							>
								Register
							</Button>
						</form>
					</Form>
					{isCloud && (
						<OnboardingLinks>
							<OnboardingPrompt question="Have an account?">
								<Link to="/">Sign in</Link>
							</OnboardingPrompt>
							<OnboardingPrompt question="Trouble signing in?">
								<Link to="/send-reset-password">Reset password</Link>
							</OnboardingPrompt>
						</OnboardingLinks>
					)}
				</CardContent>
			)}
		</>
	);
};
