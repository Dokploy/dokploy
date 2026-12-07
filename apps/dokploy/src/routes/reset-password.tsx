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
import { authClient } from "~/lib/auth-client";

const resetPasswordSchema = z
	.object({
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
			.min(8, {
				message: "Password must be at least 8 characters",
			}),
	})
	.refine((data) => data.password === data.confirmPassword, {
		message: "Passwords do not match",
		path: ["confirmPassword"],
	});

type ResetPasswordForm = z.infer<typeof resetPasswordSchema>;

export const Route = createFileRoute("/reset-password")({
	validateSearch: (search: Record<string, unknown>): { token?: string } => ({
		token: typeof search.token === "string" ? search.token : undefined,
	}),
	beforeLoad: async ({ context, search }) => {
		if (!(await context.trpc.settings.isCloud.fetch())) {
			throw redirect({ to: "/" });
		}
		if (!search.token) {
			throw redirect({ to: "/" });
		}
	},
	component: ResetPasswordPage,
});

function ResetPasswordPage() {
	return (
		<OnboardingLayout>
			<ResetPassword />
		</OnboardingLayout>
	);
}

function ResetPassword() {
	const { token } = Route.useSearch();
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const navigate = useNavigate();
	const form = useForm<ResetPasswordForm>({
		defaultValues: {
			password: "",
			confirmPassword: "",
		},
		resolver: zodResolver(resetPasswordSchema),
	});

	useEffect(() => {
		form.reset();
	}, [form, form.reset, form.formState.isSubmitSuccessful]);

	const onSubmit = async (values: ResetPasswordForm) => {
		setIsLoading(true);
		const { error } = await authClient.resetPassword({
			newPassword: values.password,
			token: token ?? "",
		});

		if (error) {
			setError(error.message || "An error occurred");
		} else {
			toast.success("Password reset successfully");
			navigate({ to: "/" });
		}
		setIsLoading(false);
	};
	return (
		<>
			<OnboardingHeader
				title="Reset Password"
				description="Enter your new password"
			/>
			<CardContent className="p-0">
				{error && (
					<AlertBlock type="error" className="mb-4">
						{error}
					</AlertBlock>
				)}
				<Form {...form}>
					<form
						method="post"
						onSubmit={form.handleSubmit(onSubmit)}
						className="space-y-4"
					>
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
						<Button type="submit" isLoading={isLoading} className="w-full">
							Confirm
						</Button>
					</form>
				</Form>
				<OnboardingLinks>
					<OnboardingPrompt question="Changed your mind?">
						<Link to="/">Sign in</Link>
					</OnboardingPrompt>
					<OnboardingPrompt question="Still need help?">
						<a
							href="https://dokploy.com/contact"
							target="_blank"
							rel="noreferrer"
						>
							Contact us
						</a>
					</OnboardingPrompt>
				</OnboardingLinks>
			</CardContent>
		</>
	);
}
