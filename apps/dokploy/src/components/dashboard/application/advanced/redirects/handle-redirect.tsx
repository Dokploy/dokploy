import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { BillingLink } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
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
import { TabIndicator } from "~/components/ui/tab-indicator";
import { api } from "~/utils/api";
import { SwitchRow } from "../../schedules/schedule-fields";

const AddRedirectSchema = z.object({
	regex: z.string().min(1, "Regex required"),
	permanent: z.boolean().default(false),
	replacement: z.string().min(1, "Replacement required"),
});

type AddRedirect = z.infer<typeof AddRedirectSchema>;

// Default presets
const redirectPresets = [
	// {
	// 	label: "Allow www & non-www.",
	// 	redirect: {
	// 		regex: "",
	// 		permanent: false,
	// 		replacement: "",
	// 	},
	// },
	{
		id: "to-www",
		label: "Redirect to www",
		redirect: {
			regex: "^https?://(?:www.)?(.+)",
			permanent: true,
			replacement: "https://www.${1}",
		},
	},
	{
		id: "to-non-www",
		label: "Redirect to non-www",
		redirect: {
			regex: "^https?://www.(.+)",
			permanent: true,
			replacement: "https://${1}",
		},
	},
];

interface Props {
	applicationId: string;
	redirectId?: string;
	children?: React.ReactNode;
}

export const HandleRedirect = ({
	applicationId,
	redirectId,
	children = "Add",
}: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const [presetSelected, setPresetSelected] = useState("");

	const { data, refetch } = api.redirects.one.useQuery(
		{
			redirectId: redirectId || "",
		},
		{
			enabled: !!redirectId,
		},
	);

	const utils = api.useUtils();

	const { mutateAsync, isPending, error, isError } = redirectId
		? api.redirects.update.useMutation()
		: api.redirects.create.useMutation();

	const form = useForm({
		defaultValues: {
			permanent: false,
			regex: "",
			replacement: "",
		},
		resolver: zodResolver(AddRedirectSchema),
	});

	useEffect(() => {
		form.reset({
			permanent: data?.permanent || false,
			regex: data?.regex || "",
			replacement: data?.replacement || "",
		});
	}, [form, form.reset, form.formState.isSubmitSuccessful, data]);

	const onSubmit = async (data: AddRedirect) => {
		await mutateAsync({
			applicationId,
			...data,
			redirectId: redirectId || "",
		})
			.then(async () => {
				toast.success(redirectId ? "Redirect Updated" : "Redirect Created");
				await utils.application.one.invalidate({
					applicationId,
				});
				if (redirectId) refetch();
				await utils.application.readTraefikConfig.invalidate({
					applicationId,
				});
				onDialogToggle(false);
			})
			.catch(() => {
				toast.error(
					redirectId
						? "Error updating the redirect"
						: "Error creating the redirect",
				);
			});
	};

	const onDialogToggle = (open: boolean) => {
		setIsOpen(open);
		// commented for the moment because not resetting the form if accidentally closed the dialog can be considered as a feature instead of a bug
		// setPresetSelected("");
		// form.reset();
	};

	const onPresetSelect = (presetId: string) => {
		const redirectPreset = redirectPresets.find(
			(preset) => preset.id === presetId,
		)?.redirect;
		if (!redirectPreset) return;
		const { regex, permanent, replacement } = redirectPreset;
		form.reset({ regex, permanent, replacement }, { keepDefaultValues: true });
		setPresetSelected(presetId);
	};

	return (
		<Dialog open={isOpen} onOpenChange={onDialogToggle}>
			<DialogTrigger asChild>
				{redirectId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="xs">
						<Plus className="size-3.5" />
						{children}
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>
						{redirectId ? "Edit redirect" : "Add redirect"}
					</DialogTitle>
				</DialogHeader>

				<div className="relative isolate flex flex-wrap items-center gap-2">
					<span className="text-xs text-muted-foreground">Presets</span>
					{redirectPresets.map((preset) => (
						<button
							key={preset.id}
							type="button"
							aria-pressed={presetSelected === preset.id}
							onClick={() => onPresetSelect(preset.id)}
							className={
								presetSelected === preset.id
									? "h-7 rounded-md bg-foreground/10 px-2.5 text-xs font-medium text-foreground ring-1 ring-muted-foreground/30"
									: "h-7 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
							}
						>
							{preset.label}
						</button>
					))}
					<TabIndicator variant="segment" />
				</div>

				<Form {...form}>
					<form
						id="hook-form-add-redirect"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						<div className="flex flex-col gap-4">
							<FormField
								control={form.control}
								name="regex"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Regex</FormLabel>
										<FormControl>
											<Input placeholder="^http://localhost/(.*)" {...field} />
										</FormControl>

										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="replacement"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Replacement</FormLabel>
										<FormControl>
											<Input placeholder="http://mydomain/$1" {...field} />
										</FormControl>

										<FormMessage />
									</FormItem>
								)}
							/>

							<FormField
								control={form.control}
								name="permanent"
								render={({ field }) => (
									<div className="rounded-lg border border-border">
										<SwitchRow
											title="Permanent"
											description="301 instead of 302"
											checked={!!field.value}
											onCheckedChange={field.onChange}
										/>
									</div>
								)}
							/>
						</div>
					</form>

					{isError && (
						<p className="app-error">
							{error?.message}
							<BillingLink message={error?.message} />
						</p>
					)}

					<DialogFooter>
						<Button
							variant="secondary"
							type="button"
							onClick={() => setIsOpen(false)}
						>
							Cancel
						</Button>
						<Button
							isLoading={isPending}
							form="hook-form-add-redirect"
							type="submit"
						>
							{!redirectId && <Plus />}
							{redirectId ? "Save" : "Add redirect"}
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
