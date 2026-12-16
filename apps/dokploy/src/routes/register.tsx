import {
	STRONG_PASSWORD_MESSAGE,
	STRONG_PASSWORD_REGEX,
} from "@dokploy/server/utils/password-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useQueryClient } from "@tanstack/react-query";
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
import { OnboardingLayout } from "~/components/layouts/onboarding-layout";
import { SignInWithGithub } from "~/components/proprietary/auth/sign-in-with-github";
import { SignInWithGoogle } from "~/components/proprietary/auth/sign-in-with-google";
import { SignupShowcase } from "~/components/proprietary/auth/signup-showcase";
import { AlertBlock } from "~/components/shared/alert-block";
import { Logo } from "~/components/shared/logo";
import { Button } from "~/components/ui/button";
import { CardContent, CardDescription, CardTitle } from "~/components/ui/card";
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
import {
	parsePricingSelection,
	savePricingSelection,
	toPricingQuery,
	validatePricingSearch,
} from "~/lib/pricing-selection";
import { useWhitelabelingPublic } from "~/utils/hooks/use-whitelabeling";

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
	validateSearch: validatePricingSearch,
	beforeLoad: async ({ context, search }) => {
		const isCloud = await context.trpc.settings.isCloud.fetch();
		if (isCloud) {
			const session = await context.trpc.user.session.fetch().catch(() => null);
			if (session) {
				throw redirect({ to: "/dashboard/home", search });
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
	const search = Route.useSearch();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { config: whitelabeling } = useWhitelabelingPublic();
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

	const selection = parsePricingSelection(search);
	useEffect(() => {
		if (selection) savePricingSelection(selection);
	}, [search.plan, search.interval]);

	const onSubmit = async (values: Register) => {
		const { data, error } = await authClient.signUp.email({
			email: values.email,
			password: values.password,
			name: values.name,
			lastName: values.lastName,
			// Carries the plan to a verification link opened on another device.
			...(selection && {
				callbackURL: `/dashboard/home?${toPricingQuery(selection)}`,
			}),
		});

		if (error) {
			setIsError(true);
			setError(error.message || "An error occurred");
		} else {
			toast.success("User registered successfully", {
				duration: 2000,
			});
			if (!isCloud) {
				await queryClient.invalidateQueries({ refetchType: "none" });
				navigate({ to: "/" });
			} else {
				pushToDataLayer("sign_up", { method: "email" });
				setData(data);
			}
		}
	};
	return (
		<div className="">
			<div className="flex  w-full items-center justify-center ">
				<div className="flex flex-col items-center gap-4 w-full">
					<CardTitle className="text-2xl font-bold flex  items-center gap-2">
						<Link to="/" className="flex flex-row items-center gap-2">
							<Logo
								className="size-12"
								logoUrl={
									whitelabeling?.loginLogoUrl ||
									whitelabeling?.logoUrl ||
									undefined
								}
								logoLightUrl={
									whitelabeling?.loginLogoLightUrl ||
									whitelabeling?.logoLightUrl ||
									undefined
								}
							/>
						</Link>
						{isCloud ? "Create your Dokploy account" : "Setup the server"}
					</CardTitle>
					<CardDescription className="text-center">
						{isCloud
							? "Deploy apps to a server you own. Setup takes about 5 minutes."
							: "Enter your email and password to setup the server"}
					</CardDescription>
					<div className="mx-auto w-full max-w-lg bg-transparent">
						{isError && (
							<div className="my-2 flex flex-row items-center gap-2 rounded-lg bg-red-50 p-2 dark:bg-red-950">
								<AlertTriangle className="text-red-600 dark:text-red-400" />
								<span className="text-sm text-red-600 dark:text-red-400">
									{error}
								</span>
							</div>
						)}
						{isCloud && data && (
							<AlertBlock type="success" className="my-2">
								<span>
									Registered successfully, please check your inbox or spam
									folder to confirm your account.
								</span>
							</AlertBlock>
						)}
						<CardContent className="p-0">
							{isCloud && (
								<div className="flex flex-col gap-2">
									<SignInWithGithub />
									<SignInWithGoogle />
								</div>
							)}
							{isCloud && (
								<p className="mb-4 text-center text-xs text-muted-foreground">
									Or register with email
								</p>
							)}
							<Form {...form}>
								<form
									method="post"
									onSubmit={form.handleSubmit(onSubmit)}
									className="grid gap-4"
								>
									<div className="space-y-4">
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
															placeholder="Password"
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
											{isCloud ? "Create account" : "Register"}
										</Button>
									</div>
								</form>
							</Form>
							<div className="flex flex-row justify-between flex-wrap">
								{isCloud && (
									<div className="mt-4 text-center text-sm flex gap-2 text-muted-foreground">
										Already have account?
										<Link className="underline" to="/">
											Sign in
										</Link>
									</div>
								)}

								<div className="mt-4 text-center text-sm flex flex-row justify-center gap-2  text-muted-foreground">
									Need help?
									<a
										className="underline"
										href="https://dokploy.com/contact"
										target="_blank"
										rel="noreferrer"
									>
										Contact us
									</a>
								</div>
							</div>
						</CardContent>
					</div>
				</div>
			</div>
		</div>
	);
};
