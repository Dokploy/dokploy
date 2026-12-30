import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { FolderOpen, Loader2, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { SwitchRow } from "~/components/dashboard/application/schedules/schedule-fields";
import { CodeEditor } from "~/components/shared/code-editor";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import {
	Form,
	FormControl,
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";
import { WhitelabelingPreview } from "./whitelabeling-preview";

const safeUrlField = z
	.string()
	.refine((val) => val === "" || /^https?:\/\//i.test(val), {
		message: "Only http:// and https:// URLs are allowed",
	});

const toUrlList = (value: string) =>
	value
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

const logoListField = z
	.string()
	.refine((val) => toUrlList(val).every((url) => /^https?:\/\//i.test(url)), {
		message: "Every line has to be an http:// or https:// URL",
	})
	.refine((val) => toUrlList(val).length <= 20, {
		message: "Up to 20 logos",
	});

const safeEmailField = z
	.string()
	.trim()
	.refine((val) => val === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
		message: "Enter a valid email address",
	});

const formSchema = z
	.object({
		appName: z.string(),
		appDescription: z.string(),
		logoUrl: safeUrlField,
		faviconUrl: safeUrlField,
		customCss: z.string(),
		loginLogoUrl: safeUrlField,
		supportUrl: safeUrlField,
		docsUrl: safeUrlField,
		errorPageTitle: z.string(),
		errorPageDescription: z.string(),
		footerText: z.string(),
		ogImageUrl: safeUrlField,
		passwordResetGuide: z.string().optional(),
		supportEmail: safeEmailField.optional(),
		logoLightUrl: z.string(),
		loginLogoLightUrl: z.string(),
		faviconLightUrl: z.string(),
		dualModeBranding: z.boolean(),
		loginHeading: z.string(),
		loginDescription: z.string(),
		loginTagline: z.string(),
		loginLogos: logoListField,
	})
	.superRefine((data, ctx) => {
		if (!data.dualModeBranding) return;
		for (const field of [
			"logoLightUrl",
			"loginLogoLightUrl",
			"faviconLightUrl",
		] as const) {
			const val = data[field];
			if (val !== "" && !/^https?:\/\//i.test(val)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "Only http:// and https:// URLs are allowed",
					path: [field],
				});
			}
		}
	});

type FormSchema = z.infer<typeof formSchema>;

const DEFAULT_CSS_TEMPLATE = `/* ============================================
   Dokploy Default Theme - CSS Variables
   Modify these values to customize your instance.

   Theme colors use the oklch() color format
   (Tailwind CSS v4). You can use any valid CSS
   color, e.g. oklch(0.6 0.2 250), #3b82f6 or
   hsl(217 91% 60%).

   Chart colors (--chart-*) are the exception:
   they are still declared as raw HSL triples
   (H S% L%) because they get wrapped in hsl(...)
   where they are used.
   ============================================ */

/* ---------- Light Mode ---------- */
:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);

  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0 0);

  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.145 0 0);

  --primary: oklch(0.205 0 0);
  --primary-foreground: oklch(0.985 0 0);

  --secondary: oklch(0.97 0 0);
  --secondary-foreground: oklch(0.205 0 0);

  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.556 0 0);

  --accent: oklch(0.97 0 0);
  --accent-foreground: oklch(0.205 0 0);

  --destructive: oklch(0.577 0.245 27.325);

  --border: oklch(0.922 0 0);
  --input: oklch(0.922 0 0);
  --ring: oklch(0.708 0 0);
  --radius: 0.625rem;

  /* Sidebar */
  --sidebar: oklch(0.985 0 0);
  --sidebar-foreground: oklch(0.145 0 0);
  --sidebar-primary: oklch(0.205 0 0);
  --sidebar-primary-foreground: oklch(0.985 0 0);
  --sidebar-accent: oklch(0.97 0 0);
  --sidebar-accent-foreground: oklch(0.205 0 0);
  --sidebar-border: oklch(0.922 0 0);
  --sidebar-ring: oklch(0.708 0 0);

  /* Charts (raw HSL triples: H S% L%) */
  --chart-1: 173 58% 39%;
  --chart-2: 12 76% 61%;
  --chart-3: 197 37% 24%;
  --chart-4: 43 74% 66%;
  --chart-5: 27 87% 67%;
}

/* ---------- Dark Mode ---------- */
.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);

  --card: oklch(0.205 0 0);
  --card-foreground: oklch(0.985 0 0);

  --popover: oklch(0.205 0 0);
  --popover-foreground: oklch(0.985 0 0);

  --primary: oklch(0.922 0 0);
  --primary-foreground: oklch(0.205 0 0);

  --secondary: oklch(0.269 0 0);
  --secondary-foreground: oklch(0.985 0 0);

  --muted: oklch(0.269 0 0);
  --muted-foreground: oklch(0.708 0 0);

  --accent: oklch(0.269 0 0);
  --accent-foreground: oklch(0.985 0 0);

  --destructive: oklch(0.704 0.191 22.216);

  --border: oklch(1 0 0 / 10%);
  --input: oklch(1 0 0 / 15%);
  --ring: oklch(0.556 0 0);

  /* Sidebar */
  --sidebar: oklch(0.205 0 0);
  --sidebar-foreground: oklch(0.985 0 0);
  --sidebar-primary: oklch(0.488 0.243 264.376);
  --sidebar-primary-foreground: oklch(0.985 0 0);
  --sidebar-accent: oklch(0.269 0 0);
  --sidebar-accent-foreground: oklch(0.985 0 0);
  --sidebar-border: oklch(1 0 0 / 10%);
  --sidebar-ring: oklch(0.556 0 0);

  /* Charts (raw HSL triples: H S% L%) */
  --chart-1: 220 70% 50%;
  --chart-2: 340 75% 55%;
  --chart-3: 30 80% 55%;
  --chart-4: 280 65% 60%;
  --chart-5: 160 60% 45%;
}

/* ---------- Custom Styles ---------- */
/* Add your own CSS rules below */
`;

export function WhitelabelingSettings() {
	const utils = api.useUtils();
	const {
		data,
		isPending: isLoading,
		refetch,
	} = api.whitelabeling.get.useQuery();

	const { mutateAsync: updateWhitelabeling, isPending: isUpdating } =
		api.whitelabeling.update.useMutation();

	const { mutateAsync: resetWhitelabeling, isPending: isResetting } =
		api.whitelabeling.reset.useMutation();

	const form = useForm<FormSchema>({
		defaultValues: {
			appName: "",
			appDescription: "",
			logoUrl: "",
			faviconUrl: "",
			customCss: "",
			loginLogoUrl: "",
			supportUrl: "",
			docsUrl: "",
			errorPageTitle: "",
			errorPageDescription: "",
			footerText: "",
			ogImageUrl: "",
			passwordResetGuide: "",
			supportEmail: "",
			logoLightUrl: "",
			loginLogoLightUrl: "",
			faviconLightUrl: "",
			dualModeBranding: false,
			loginHeading: "",
			loginDescription: "",
			loginTagline: "",
			loginLogos: "",
		},
		resolver: zodResolver(formSchema),
	});

	useEffect(() => {
		if (data) {
			form.reset({
				appName: data.appName ?? "",
				appDescription: data.appDescription ?? "",
				logoUrl: data.logoUrl ?? "",
				faviconUrl: data.faviconUrl ?? "",
				customCss: data.customCss ?? "",
				loginLogoUrl: data.loginLogoUrl ?? "",
				supportUrl: data.supportUrl ?? "",
				docsUrl: data.docsUrl ?? "",
				errorPageTitle: data.errorPageTitle ?? "",
				errorPageDescription: data.errorPageDescription ?? "",
				footerText: data.footerText ?? "",
				ogImageUrl: data.ogImageUrl ?? "",
				passwordResetGuide: data.passwordResetGuide ?? "",
				supportEmail: data.supportEmail ?? "",
				logoLightUrl: data.logoLightUrl ?? "",
				loginLogoLightUrl: data.loginLogoLightUrl ?? "",
				faviconLightUrl: data.faviconLightUrl ?? "",
				dualModeBranding: data.dualModeBranding ?? false,
				loginHeading: data.loginHeading ?? "",
				loginDescription: data.loginDescription ?? "",
				loginTagline: data.loginTagline ?? "",
				loginLogos: data.loginLogos?.join("\n") ?? "",
			});
		}
	}, [data, form]);

	if (isLoading) {
		return (
			<div className="flex min-h-[25vh] items-center justify-center">
				<Loader2 className="size-5 animate-spin text-muted-foreground" />
			</div>
		);
	}

	const onSubmit = async (values: FormSchema) => {
		await updateWhitelabeling({
			whitelabelingConfig: {
				appName: values.appName || null,
				appDescription: values.appDescription || null,
				logoUrl: values.logoUrl || null,
				faviconUrl: values.faviconUrl || null,
				customCss: values.customCss || null,
				loginLogoUrl: values.loginLogoUrl || null,
				supportUrl: values.supportUrl || null,
				docsUrl: values.docsUrl || null,
				errorPageTitle: values.errorPageTitle || null,
				errorPageDescription: values.errorPageDescription || null,
				footerText: values.footerText || null,
				ogImageUrl: values.ogImageUrl || null,
				passwordResetGuide: values.passwordResetGuide || null,
				supportEmail: values.supportEmail || null,
				logoLightUrl: values.logoLightUrl || null,
				loginLogoLightUrl: values.loginLogoLightUrl || null,
				faviconLightUrl: values.faviconLightUrl || null,
				dualModeBranding: values.dualModeBranding,
				loginHeading: values.loginHeading.trim() || null,
				loginDescription: values.loginDescription.trim() || null,
				loginTagline: values.loginTagline.trim() || null,
				loginLogos: toUrlList(values.loginLogos),
			},
		})
			.then(async () => {
				toast.success("Whitelabeling settings updated");
				await refetch();
				await utils.whitelabeling.getPublic.invalidate();
				await utils.whitelabeling.get.invalidate();
			})
			.catch((error) => {
				toast.error(
					error?.message || "Failed to update whitelabeling settings",
				);
			});
	};

	const handleReset = async () => {
		await resetWhitelabeling()
			.then(async () => {
				toast.success("Whitelabeling settings reset to defaults");
				await refetch();
				await utils.whitelabeling.getPublic.invalidate();
				await utils.whitelabeling.get.invalidate();
			})
			.catch((error) => {
				toast.error(error?.message || "Failed to reset whitelabeling settings");
			});
	};

	const textField = (
		name: Exclude<keyof FormSchema, "dualModeBranding">,
		label: string,
		placeholder: string,
		className?: string,
	) => (
		<FormField
			control={form.control}
			name={name}
			render={({ field }) => (
				<FormItem className={className}>
					<FormLabel>{label}</FormLabel>
					<FormControl>
						<Input placeholder={placeholder} {...field} />
					</FormControl>
					<FormMessage />
				</FormItem>
			)}
		/>
	);

	const dualMode = form.watch("dualModeBranding");

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col">
				<Block title="Preview" description="How the sidebar header looks.">
					<WhitelabelingPreview config={form.watch()} />
				</Block>

				<Block
					title="Branding"
					description="Empty fields fall back to Dokploy's defaults."
				>
					<div className={`${panel} grid gap-4 p-5 sm:grid-cols-2`}>
						{textField("appName", "App name", "Dokploy")}
						{textField(
							"appDescription",
							"Tagline",
							"The Open Source alternative to Netlify, Vercel, Heroku.",
						)}
						{textField("logoUrl", "Logo URL", "https://example.com/logo.svg")}
						{textField(
							"loginLogoUrl",
							"Login logo URL",
							"https://example.com/login-logo.svg",
						)}
						{textField(
							"faviconUrl",
							"Favicon URL",
							"https://example.com/favicon.ico",
						)}
						{textField(
							"ogImageUrl",
							"OG image URL",
							"https://example.com/og.png",
						)}
					</div>
				</Block>

				<Block
					title="Login page"
					description="The panel next to the login form."
				>
					<div className={`${panel} grid gap-4 p-5 sm:grid-cols-2`}>
						{textField("loginHeading", "Heading", "Deploy on servers you own.")}
						{textField(
							"loginDescription",
							"Description",
							"Uses the tagline when empty",
						)}
						{textField(
							"loginTagline",
							"Footer tagline",
							"Trusted by teams at",
							"sm:col-span-2",
						)}
						<FormField
							control={form.control}
							name="loginLogos"
							render={({ field }) => (
								<FormItem className="sm:col-span-2">
									<FormLabel>Logos</FormLabel>
									<FormControl>
										<Textarea
											placeholder={
												"https://example.com/customer-one.svg\nhttps://example.com/customer-two.svg"
											}
											className="min-h-[96px]"
											{...field}
										/>
									</FormControl>
									<FormDescription>
										One image URL per line, scrolling below the footer tagline.
										Use logos that read well in both dark and light mode.
									</FormDescription>
									<FormMessage />
								</FormItem>
							)}
						/>
					</div>
				</Block>

				<Block
					title="Light mode logos"
					description="Separate logos for the light theme."
				>
					<div className={panel}>
						<FormField
							control={form.control}
							name="dualModeBranding"
							render={({ field }) => (
								<SwitchRow
									title="Use light mode logos"
									description="The Branding logos are then used for dark mode."
									checked={field.value}
									onCheckedChange={(checked) => {
										field.onChange(checked);
										if (!checked) {
											form.clearErrors([
												"logoLightUrl",
												"loginLogoLightUrl",
												"faviconLightUrl",
											]);
										}
									}}
								/>
							)}
						/>
						{dualMode && (
							<div className="grid gap-4 border-border border-t p-5 sm:grid-cols-2">
								{textField(
									"logoLightUrl",
									"Logo URL",
									"https://example.com/logo-light.svg",
								)}
								{textField(
									"loginLogoLightUrl",
									"Login logo URL",
									"https://example.com/login-logo-light.svg",
								)}
								{textField(
									"faviconLightUrl",
									"Favicon URL",
									"https://example.com/favicon-light.ico",
								)}
								<p className="self-end pb-2 text-xs text-muted-foreground">
									The favicon follows the OS theme, not the app theme.
								</p>
							</div>
						)}
					</div>
				</Block>

				<Block
					title="Custom CSS"
					description="Injected globally on every page."
				>
					<FormField
						control={form.control}
						name="customCss"
						render={({ field }) => (
							<FormItem className={panel}>
								<FormControl>
									<div className="max-h-[350px] overflow-auto">
										<CodeEditor
											language="css"
											value={field.value}
											onChange={field.onChange}
											placeholder="/* Load the defaults to start from the theme variables */"
											lineWrapping
										/>
									</div>
								</FormControl>
								<FormMessage className="px-5" />
								<div className="flex items-center justify-between gap-4 border-border border-t bg-background px-5 py-2.5">
									<span className="text-xs text-muted-foreground/70">
										Theme variables use oklch().
									</span>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() =>
											form.setValue("customCss", DEFAULT_CSS_TEMPLATE)
										}
									>
										<FolderOpen />
										Load defaults
									</Button>
								</div>
							</FormItem>
						)}
					/>
				</Block>

				<Block title="Links" description="Footer text and sidebar links.">
					<div className={`${panel} grid gap-4 p-5 sm:grid-cols-2`}>
						{textField(
							"footerText",
							"Footer text",
							"Powered by Your Company",
							"sm:col-span-2",
						)}
						{textField(
							"supportUrl",
							"Support URL",
							"https://support.example.com",
						)}
						{textField(
							"docsUrl",
							"Documentation URL",
							"https://docs.example.com",
						)}
					</div>
				</Block>

				<Block title="Error page" description="Shown when something breaks.">
					<div className={`${panel} grid gap-4 p-5`}>
						{textField("errorPageTitle", "Title", "Something went wrong")}
						<FormField
							control={form.control}
							name="errorPageDescription"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Description</FormLabel>
									<FormControl>
										<Textarea
											placeholder="We're sorry, but an unexpected error occurred. Please try again later."
											className="min-h-[72px]"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</div>
				</Block>

				<Block
					title="Password reset"
					description={`Replaces the "Lost your password?" guide when a support email is set.`}
				>
					<div className={`${panel} grid gap-4 p-5`}>
						{textField("supportEmail", "Support email", "support@example.com")}
						<FormField
							control={form.control}
							name="passwordResetGuide"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Guide</FormLabel>
									<FormControl>
										<Textarea
											placeholder="To reset your password, please contact your administrator."
											className="min-h-[72px]"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</div>
				</Block>

				<div className="flex items-center justify-end gap-2 pt-6 max-sm:*:flex-1">
					<DialogAction
						title="Reset whitelabeling"
						description="All whitelabeling settings go back to Dokploy's defaults."
						type="destructive"
						onClick={handleReset}
					>
						<Button
							variant="outline"
							size="sm"
							type="button"
							isLoading={isResetting}
						>
							<RotateCcw className="size-3.5" />
							Reset to defaults
						</Button>
					</DialogAction>
					<Button type="submit" size="sm" isLoading={isUpdating}>
						Save changes
					</Button>
				</div>
			</form>
		</Form>
	);
}

const panel = "app-sheet overflow-hidden";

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
		<section className="grid gap-4 border-border border-b py-6 first:pt-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
			<div className="flex flex-col gap-1">
				<h3 className="m-0 font-medium text-[16px] tracking-[-0.01em]">
					{title}
				</h3>
				<p className="m-0 text-[14px] text-muted-foreground leading-[1.5]">
					{description}
				</p>
			</div>
			<div className="min-w-0">{children}</div>
		</section>
	);
}
