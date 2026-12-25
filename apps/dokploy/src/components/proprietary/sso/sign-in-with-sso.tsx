import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { LogIn } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { authClient } from "~/lib/auth-client";
import { getPostLoginUrl } from "~/lib/mcp-oauth";

const ssoEmailSchema = z.object({
	email: z
		.string()
		.trim()
		.min(1, "Enter your work email")
		.email("Enter a valid email address"),
});

type SSOEmailForm = z.infer<typeof ssoEmailSchema>;

interface SignInWithSSOProps {
	children?: (openSSO: () => void) => React.ReactNode;
	enforce?: boolean;
}

export function SignInWithSSO({
	children,
	enforce = false,
}: SignInWithSSOProps) {
	const [expanded, setExpanded] = useState(false);

	const form = useForm<SSOEmailForm>({
		resolver: zodResolver(ssoEmailSchema),
		defaultValues: { email: "" },
	});

	const onSubmit = async (values: SSOEmailForm) => {
		try {
			const { data, error } = await authClient.signIn.sso({
				email: values.email,
				callbackURL: getPostLoginUrl(),
				errorCallbackURL: "/",
			});
			if (error) {
				toast.error(error.message ?? "Failed to sign in with SSO");
				return;
			}
			if (data?.url) {
				window.location.href = data.url;
			}
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to sign in with SSO",
			);
		}
	};

	if (!expanded) {
		if (!enforce && children) return <>{children(() => setExpanded(true))}</>;
		return (
			<Button
				type="button"
				variant="outline"
				className="w-full"
				onClick={() => setExpanded(true)}
			>
				<LogIn className="size-3.5" />
				Sign in with SSO
			</Button>
		);
	}

	return (
		<Form {...form}>
			<form
				onSubmit={form.handleSubmit(onSubmit)}
				className="flex flex-col gap-3"
			>
				<FormField
					control={form.control}
					name="email"
					render={({ field }) => (
						<FormItem>
							<FormLabel>Work email</FormLabel>
							<FormControl>
								<Input
									type="email"
									placeholder="you@company.com"
									autoComplete="email"
									autoFocus
									disabled={form.formState.isSubmitting}
									{...field}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				<Button
					type="submit"
					className="w-full"
					isLoading={form.formState.isSubmitting}
				>
					<LogIn />
					Continue with SSO
				</Button>
				{!enforce && (
					<button
						type="button"
						onClick={() => setExpanded(false)}
						className="self-center text-[13px] text-muted-foreground hover:text-foreground"
					>
						Use another method
					</button>
				)}
			</form>
		</Form>
	);
}
