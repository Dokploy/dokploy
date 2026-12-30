import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { FolderOpen, Loader2, RotateCcw } from "lucide-react";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CodeEditor } from "~/components/shared/code-editor";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	CardFooterRow,
	SettingRow,
	StackedCard,
} from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";
import { WhitelabelingPreview } from "./whitelabeling-preview";

const isHttpUrl = (value: string) => /^https?:\/\//i.test(value);

const safeUrlField = z.string().refine((val) => val === "" || isHttpUrl(val), {
	message: "Only http:// and https:// URLs are allowed",
});

const toUrlList = (value: string) =>
	value
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

const logoListField = z
	.string()
	.refine((val) => toUrlList(val).every(isHttpUrl), {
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
			if (val !== "" && !isHttpUrl(val)) {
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

const CONTROL = "w-full lg:w-1/2 lg:flex-none";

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

	const fieldRow = (
		name: Exclude<keyof FormSchema, "dualModeBranding">,
		label: string,
		description: string,
		placeholder: string,
		multiline?: "text" | "list",
	) => (
		<SettingRow
			title={label}
			description={description}
			className="lg:items-start"
		>
			<FormField
				control={form.control}
				name={name}
				render={({ field }) => (
					<FormItem className={CONTROL}>
						<FormControl>
							{multiline === "list" ? (
								<CodeEditor
									language="shell"
									lineWrapping
									maxHeight="81px"
									placeholder={placeholder}
									className="[&_.cm-editor]:rounded-lg"
									onCreateEditor={(view) =>
										view.contentDOM.setAttribute("aria-label", label)
									}
									{...field}
								/>
							) : multiline ? (
								<Textarea
									aria-label={label}
									placeholder={placeholder}
									className="max-h-[78px] min-h-10 resize-none"
									{...field}
								/>
							) : (
								<Input
									aria-label={label}
									placeholder={placeholder}
									{...field}
								/>
							)}
						</FormControl>
						<FormMessage />
					</FormItem>
				)}
			/>
		</SettingRow>
	);

	const dualMode = form.watch("dualModeBranding");

	return (
		<Form {...form}>
			<form
				onSubmit={form.handleSubmit(onSubmit)}
				className="flex flex-col gap-4"
			>
				<StackedCard
					title="Preview"
					description="How the sidebar header looks."
					className="p-0"
				>
					<WhitelabelingPreview config={form.watch()} />
				</StackedCard>

				<StackedCard
					title="Branding"
					description="Empty fields fall back to Dokploy's defaults."
					className="p-0"
				>
					{fieldRow(
						"appName",
						"App name",
						"In the browser tab, on the login page and on error pages.",
						"Dokploy",
					)}
					{fieldRow(
						"appDescription",
						"Tagline",
						"Shown when someone shares a link to your instance.",
						"The Open Source alternative to Netlify, Vercel, Heroku.",
					)}
					{fieldRow(
						"logoUrl",
						"Logo URL",
						"On error pages, and on the login page if that has no logo.",
						"https://example.com/logo.svg",
					)}
					{fieldRow(
						"loginLogoUrl",
						"Login logo URL",
						"On the login page.",
						"https://example.com/login-logo.svg",
					)}
					{fieldRow(
						"faviconUrl",
						"Favicon URL",
						"The small icon in the browser tab.",
						"https://example.com/favicon.ico",
					)}
					{fieldRow(
						"ogImageUrl",
						"OG image URL",
						"The picture shown when someone shares a link.",
						"https://example.com/og.png",
					)}
				</StackedCard>

				<StackedCard
					title="Login page"
					description="The panel next to the login form."
					className="p-0"
				>
					{fieldRow(
						"loginHeading",
						"Heading",
						"The large text in the middle of the panel.",
						"Deploy on servers you own.",
					)}
					{fieldRow(
						"loginDescription",
						"Description",
						"The text under the heading.",
						"Uses the tagline when empty",
					)}
					{fieldRow(
						"loginTagline",
						"Footer tagline",
						"The line above the logos.",
						"Trusted by teams at",
					)}
					{fieldRow(
						"loginLogos",
						"Logos",
						"One image URL per line. Pick logos that work in dark and light mode.",
						"https://example.com/customer-one.svg",
						"list",
					)}
				</StackedCard>

				<StackedCard
					title="Light mode logos"
					description="Separate logos for the light theme."
					className="p-0"
				>
					<SettingRow
						title="Use light mode logos"
						description="The Branding logos are then used for dark mode."
					>
						<FormField
							control={form.control}
							name="dualModeBranding"
							render={({ field }) => (
								<Switch
									aria-label="Use light mode logos"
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
					</SettingRow>
					{dualMode && (
						<>
							{fieldRow(
								"logoLightUrl",
								"Logo URL",
								"Replaces the logo in light mode.",
								"https://example.com/logo-light.svg",
							)}
							{fieldRow(
								"loginLogoLightUrl",
								"Login logo URL",
								"Replaces the login logo in light mode.",
								"https://example.com/login-logo-light.svg",
							)}
							{fieldRow(
								"faviconLightUrl",
								"Favicon URL",
								"Follows the OS theme, not the app theme.",
								"https://example.com/favicon-light.ico",
							)}
						</>
					)}
				</StackedCard>

				<StackedCard
					title="Custom CSS"
					description="Injected globally on every page."
					className="p-0"
				>
					<FormField
						control={form.control}
						name="customCss"
						render={({ field }) => (
							<FormItem>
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
								<FormMessage className="px-4" />
							</FormItem>
						)}
					/>
					<CardFooterRow hint="Theme variables use oklch().">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => form.setValue("customCss", DEFAULT_CSS_TEMPLATE)}
						>
							<FolderOpen />
							Load defaults
						</Button>
					</CardFooterRow>
				</StackedCard>

				<StackedCard
					title="Links"
					description="Footer text and sidebar links."
					className="p-0"
				>
					{fieldRow(
						"footerText",
						"Footer text",
						"At the bottom of the sidebar and on error pages.",
						"Powered by Your Company",
					)}
					{fieldRow(
						"supportUrl",
						"Support URL",
						"Where the Support button in the sidebar goes.",
						"https://support.example.com",
					)}
					{fieldRow(
						"docsUrl",
						"Documentation URL",
						"Where the Docs button in the sidebar goes.",
						"https://docs.example.com",
					)}
				</StackedCard>

				<StackedCard
					title="Error page"
					description="Shown when something breaks."
					className="p-0"
				>
					{fieldRow(
						"errorPageTitle",
						"Title",
						"The heading of the page.",
						"Something went wrong",
					)}
					{fieldRow(
						"errorPageDescription",
						"Description",
						"The text under the title.",
						"We're sorry, but an unexpected error occurred. Please try again later.",
						"text",
					)}
				</StackedCard>

				<StackedCard
					title="Password reset"
					description={`Replaces the "Lost your password?" guide when a support email is set.`}
					className="p-0"
				>
					{fieldRow(
						"supportEmail",
						"Support email",
						"Who users write to for a new password.",
						"support@example.com",
					)}
					{fieldRow(
						"passwordResetGuide",
						"Guide",
						"The text shown above the email.",
						"To reset your password, please contact your administrator.",
						"text",
					)}
				</StackedCard>

				<div className="flex items-center justify-end gap-2 pt-2 max-sm:*:flex-1">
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
