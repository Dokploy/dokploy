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
import { Plus, UserPlus } from "lucide-react";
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
import { pushToDataLayer } from "~/lib/analytics";
import { authClient } from "~/lib/auth-client";
import {
	parsePricingSelection,
	savePricingSelection,
	toPricingQuery,
	validatePricingSearch,
} from "~/lib/pricing-selection";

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
				throw redirect({ to: "/onboarding", search });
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
	component: Register,
});

function Register() {
	const { isCloud } = Route.useLoaderData();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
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
				callbackURL: `/onboarding?${toPricingQuery(selection)}`,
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
	const field = (
		name: keyof Register,
		label: string,
		props: React.ComponentProps<typeof Input> = {},
	) => (
		<FormField
			control={form.control}
			name={name}
			render={({ field }) => (
				<FormItem>
					<FormLabel>{label}</FormLabel>
					<FormControl>
						<Input {...props} {...field} />
					</FormControl>
					<FormMessage />
				</FormItem>
			)}
		/>
	);

	return (
		<OnboardingLayout
			title={isCloud ? "Create your account" : "Set up your server"}
			description={
				isCloud
					? "Deploy apps to a server you own. Setup takes about 5 minutes."
					: "Create the admin account for this instance."
			}
			footer={
				<>
					{isCloud && (
						<>
							Have an account? <Link to="/">Sign in</Link>
							<span className="text-muted-foreground/70">·</span>
						</>
					)}
					<a
						href="https://dokploy.com/contact"
						target="_blank"
						rel="noreferrer"
					>
						Need help?
					</a>
				</>
			}
		>
			{isError && <AuthError>{error}</AuthError>}
			{isCloud && data && (
				<div className="rounded-md border border-green-600/25 dark:border-green-500/25 bg-green-600/10 dark:bg-green-500/10 px-3 py-2 text-sm text-green-600 dark:text-green-500">
					Check your inbox (or spam folder) to confirm your account.
				</div>
			)}
			<Form {...form}>
				<form
					method="post"
					onSubmit={form.handleSubmit(onSubmit)}
					className="flex flex-col gap-4"
				>
					<div className="grid grid-cols-2 gap-3">
						{field("name", "First name", {
							placeholder: "John",
							autoComplete: "given-name",
						})}
						{field("lastName", "Last name", {
							placeholder: "Doe",
							autoComplete: "family-name",
						})}
					</div>
					{field("email", "Email", {
						placeholder: "you@example.com",
						autoComplete: "email",
					})}
					{field("password", "Password", {
						type: "password",
						autoComplete: "new-password",
					})}
					{field("confirmPassword", "Confirm password", {
						type: "password",
						autoComplete: "new-password",
					})}
					<Button
						type="submit"
						isLoading={form.formState.isSubmitting}
						className="w-full"
					>
						{isCloud ? <Plus /> : <UserPlus />}
						{isCloud ? "Create account" : "Register"}
					</Button>
				</form>
			</Form>
			{isCloud && (
				<>
					<AuthDivider />
					<div className="grid grid-cols-2 gap-2">
						<SignInWithGithub display="short" />
						<SignInWithGoogle display="short" />
					</div>
				</>
			)}
		</OnboardingLayout>
	);
}
