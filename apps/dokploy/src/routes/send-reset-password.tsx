import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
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

const sendResetSchema = z.object({
	email: z
		.string()
		.trim()
		.min(1, {
			message: "Email is required",
		})
		.max(255, {
			message: "Email must be at most 255 characters",
		})
		.email({
			message: "Email must be a valid email",
		}),
});

type SendResetForm = z.infer<typeof sendResetSchema>;

export const Route = createFileRoute("/send-reset-password")({
	beforeLoad: async ({ context }) => {
		if (!(await context.trpc.settings.isCloud.fetch())) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.whitelabeling.getPublic.prefetch();
	},
	component: SendResetPasswordPage,
});

function SendResetPasswordPage() {
	return (
		<OnboardingLayout>
			<SendResetPassword />
		</OnboardingLayout>
	);
}

function SendResetPassword() {
	const [error, setError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const form = useForm<SendResetForm>({
		defaultValues: {
			email: "",
		},
		resolver: zodResolver(sendResetSchema),
	});

	useEffect(() => {
		form.reset();
	}, [form, form.reset, form.formState.isSubmitSuccessful]);

	const onSubmit = async (values: SendResetForm) => {
		setIsLoading(true);
		const { error } = await authClient.requestPasswordReset({
			email: values.email,
			redirectTo: "/reset-password",
		});
		if (error) {
			setError(error.message || "An error occurred");
			setIsLoading(false);
		} else {
			toast.success("Email sent", {
				duration: 2000,
			});
		}
		setIsLoading(false);
	};
	return (
		<>
			<OnboardingHeader
				title="Reset Password"
				description="Enter your email to reset your password"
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
							name="email"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Email</FormLabel>
									<FormControl>
										<Input placeholder="Email" maxLength={255} {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<Button type="submit" isLoading={isLoading} className="w-full">
							Send Reset Link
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
