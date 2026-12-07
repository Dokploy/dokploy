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
import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import {
	OnboardingHeader,
	OnboardingLayout,
	OnboardingLinks,
	OnboardingPrompt,
} from "~/components/layouts/onboarding-layout";
import { SignupShowcase } from "~/components/proprietary/auth/signup-showcase";
import { SocialSignIn } from "~/components/proprietary/auth/social-sign-in";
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

export const Route = createFileRoute("/register")({
	beforeLoad: async ({ context }) => {
		const isCloud = await context.trpc.settings.isCloud.fetch();
		if (isCloud) {
			const session = await context.trpc.user.session.fetch().catch(() => null);
			if (session) {
				throw redirect({ to: "/dashboard/home" });
			}
		} else if (await context.trpc.settings.isAdminPresent.fetch()) {
			throw redirect({ to: "/" });
		}
		return { isCloud };
	},
	loader: async ({ context }) => {
		await context.trpc.whitelabeling.getPublic.prefetch();
		return { isCloud: context.isCloud };
	},
	component: RegisterPage,
});

function RegisterPage() {
	const { isCloud } = Route.useLoaderData();
	return (
		<OnboardingLayout leftPanel={isCloud ? <SignupShowcase /> : undefined}>
			<Register />
		</OnboardingLayout>
	);
}

const Register = () => {
	const { isCloud } = Route.useLoaderData();
	const navigate = useNavigate();
	const [isError, setIsError] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [data, setData] = useState<any>(null);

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
		form.reset();
	}, [form, form.reset, form.formState.isSubmitSuccessful]);

	const onSubmit = async (values: Register) => {
		const { data, error } = await authClient.signUp.email({
			email: values.email,
			password: values.password,
			name: values.name,
			lastName: values.lastName,
		});

		if (error) {
			setIsError(true);
			setError(error.message || "An error occurred");
		} else {
			toast.success("User registered successfully", {
				duration: 2000,
			});
			if (!isCloud) {
				navigate({ to: "/" });
			} else {
				pushToDataLayer("sign_up", { method: "email" });
				setData(data);
			}
		}
	};
	return (
		<>
			<OnboardingHeader
				title={isCloud ? "Create your Dokploy account" : "Setup the server"}
				description={
					isCloud
						? "Deploy apps to a server you own. Setup takes about 5 minutes."
						: "Enter your email and password to setup the server"
				}
			/>
			<CardContent className="p-0">
				{isError && (
					<div className="mb-4 flex flex-row items-center gap-2 rounded-lg bg-red-50 p-2 dark:bg-red-950">
						<AlertTriangle className="text-red-600 dark:text-red-400" />
						<span className="text-sm text-red-600 dark:text-red-400">
							{error}
						</span>
					</div>
				)}
				{isCloud && data && (
					<AlertBlock type="success" className="mb-4">
						<span>
							Registered successfully, please check your inbox or spam folder to
							confirm your account.
						</span>
					</AlertBlock>
				)}
				{isCloud && <SocialSignIn dividerLabel="or register with email" />}
				<Form {...form}>
					<form
						method="post"
						onSubmit={form.handleSubmit(onSubmit)}
						className="space-y-4"
					>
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
										<Input placeholder="email@dokploy.com" {...field} />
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
										<Input type="password" placeholder="Password" {...field} />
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
										<Input type="password" placeholder="Password" {...field} />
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
							{isCloud ? "Create account" : "Register"}
						</Button>
					</form>
				</Form>
				<OnboardingLinks>
					{isCloud && (
						<OnboardingPrompt question="Have an account?">
							<Link to="/">Sign in</Link>
						</OnboardingPrompt>
					)}
					<OnboardingPrompt question="Need help?">
						<a href="https://dokploy.com" target="_blank" rel="noreferrer">
							Contact us
						</a>
					</OnboardingPrompt>
				</OnboardingLinks>
			</CardContent>
		</>
	);
};
