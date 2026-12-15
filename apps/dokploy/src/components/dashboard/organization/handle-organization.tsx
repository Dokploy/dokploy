import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";

import {
	ImageIcon,
	PenBoxIcon,
	Plus,
	Save,
	Trash2,
	Upload,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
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
import { api } from "~/utils/api";
import { resizeImage } from "~/utils/image-processing";
import { sanitizeSvg } from "~/utils/sanitize-svg";

const organizationSchema = z.object({
	name: z.string().min(1, {
		message: "Organization name is required",
	}),
	logo: z.string().optional(),
});

type OrganizationFormValues = z.infer<typeof organizationSchema>;

interface Props {
	organizationId?: string;
	children?: React.ReactNode;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}

export function AddOrganization({
	organizationId,
	open: controlledOpen,
	onOpenChange: controlledOnOpenChange,
}: Props) {
	const [internalOpen, setInternalOpen] = useState(false);
	const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
	const [isUploading, setIsUploading] = useState(false);
	const uploadCounter = useRef(0);
	const isControlled = controlledOpen !== undefined;
	const open = isControlled ? controlledOpen : internalOpen;
	const setOpen = isControlled
		? controlledOnOpenChange || (() => {})
		: setInternalOpen;
	const utils = api.useUtils();
	const { data: organization } = api.organization.one.useQuery(
		{
			organizationId: organizationId ?? "",
		},
		{
			enabled: !!organizationId,
			refetchOnWindowFocus: false,
		},
	);
	const { mutateAsync, isPending } = organizationId
		? api.organization.update.useMutation()
		: api.organization.create.useMutation();

	const form = useForm<OrganizationFormValues>({
		resolver: zodResolver(organizationSchema),
		defaultValues: {
			name: "",
			logo: "",
		},
	});

	useEffect(() => {
		if (organization) {
			uploadCounter.current++;
			setIsUploading(false);
			form.reset({
				name: organization.name,
				logo: organization.logo || "",
			});
			setUploadedFileName(null);
		}
	}, [organization, form]);

	const onSubmit = async (values: OrganizationFormValues) => {
		if (isUploading) return;
		await mutateAsync({
			name: values.name,
			logo: values.logo,
			organizationId: organizationId ?? "",
		})
			.then(() => {
				form.reset();
				setUploadedFileName(null);
				toast.success(
					`Organization ${organizationId ? "updated" : "created"} successfully`,
				);
				utils.organization.all.invalidate();
				if (organizationId) {
					utils.organization.one.invalidate({ organizationId });
					utils.organization.active.invalidate();
				}
				setOpen(false);
			})
			.catch((error) => {
				console.error(error);
				toast.error(
					error?.message ??
						`Failed to ${organizationId ? "update" : "create"} organization`,
				);
			});
	};

	const handleFileUpload = async (files: FileList | null) => {
		if (!files || files.length === 0) return;
		const file = files[0];
		if (!file) return;

		const currentUploadId = ++uploadCounter.current;
		setIsUploading(true);

		const allowedTypes = [
			"image/jpeg",
			"image/jpg",
			"image/png",
			"image/svg+xml",
			"image/webp",
		];
		const fileExtension = file.name.split(".").pop()?.toLowerCase();
		const allowedExtensions = ["jpg", "jpeg", "png", "svg", "webp"];

		if (
			!allowedTypes.includes(file.type) &&
			!allowedExtensions.includes(fileExtension || "")
		) {
			toast.error("Only JPG, JPEG, PNG, WEBP, and SVG files are allowed");
			setIsUploading(false);
			return;
		}

		if (file.size > 2 * 1024 * 1024) {
			toast.error("Image size must be less than 2MB");
			setIsUploading(false);
			return;
		}

		const isSvg = file.type === "image/svg+xml" || fileExtension === "svg";

		if (isSvg) {
			try {
				const text = await file.text();
				const sanitizedDataUrl = sanitizeSvg(text);
				if (currentUploadId !== uploadCounter.current) return;
				if (!sanitizedDataUrl) {
					toast.error("Invalid SVG file");
					return;
				}
				form.setValue("logo", sanitizedDataUrl);
				form.trigger("logo");
				setUploadedFileName(file.name);
			} catch (error) {
				if (currentUploadId === uploadCounter.current) {
					toast.error("Error processing SVG");
				}
			} finally {
				if (currentUploadId === uploadCounter.current) {
					setIsUploading(false);
				}
			}
			return;
		}

		// Resize raster images to max 256x256 and convert to WebP to save space
		try {
			const resizedDataUrl = await resizeImage(file, 256);
			if (currentUploadId !== uploadCounter.current) return;
			form.setValue("logo", resizedDataUrl);
			form.trigger("logo");
			setUploadedFileName(file.name);
		} catch (error) {
			if (currentUploadId === uploadCounter.current) {
				toast.error("Error processing image");
			}
		} finally {
			if (currentUploadId === uploadCounter.current) {
				setIsUploading(false);
			}
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(val) => {
				if (!val) {
					uploadCounter.current++;
					setIsUploading(false);
				}
				setOpen(val);
			}}
		>
			{!isControlled && (
				<DialogTrigger asChild>
					{organizationId ? (
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="group hover:bg-blue-500/10"
							title="Edit organization"
						>
							<PenBoxIcon className="size-3.5 text-primary group-hover:text-blue-500" />
						</Button>
					) : (
						<button
							type="button"
							className="flex w-full items-center gap-2 rounded-md p-2 text-left text-sm hover:bg-accent hover:text-accent-foreground"
						>
							<div className="flex size-6 items-center justify-center rounded-md border bg-background">
								<Plus className="size-4" />
							</div>
							<div className="font-medium text-muted-foreground">
								Add organization
							</div>
						</button>
					)}
				</DialogTrigger>
			)}
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>
						{organizationId ? "Organization settings" : "New organization"}
					</DialogTitle>
					<DialogDescription>
						{organizationId
							? "Name and logo shown across Dokploy."
							: "A separate space for projects, members and settings."}
					</DialogDescription>
				</DialogHeader>
				<Form {...form}>
					<form
						onSubmit={form.handleSubmit(onSubmit)}
						className="flex flex-col gap-5"
					>
						<FormField
							control={form.control}
							name="logo"
							render={({ field }) => {
								const isDataUrl = field.value?.startsWith("data:");
								const clearLogo = () => {
									uploadCounter.current++;
									setIsUploading(false);
									form.setValue("logo", "");
									setUploadedFileName(null);
								};

								return (
									<FormItem className="gap-3">
										<div className="flex items-center gap-4">
											<label className="group relative flex size-16 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border bg-muted/40 transition-colors hover:border-foreground/30">
												{field.value ? (
													<img
														src={field.value}
														alt="Logo preview"
														className="size-full object-cover"
													/>
												) : (
													<span className="text-xl font-semibold text-muted-foreground">
														{form.watch("name")?.charAt(0).toUpperCase() || (
															<ImageIcon className="size-5" />
														)}
													</span>
												)}
												<input
													type="file"
													className="sr-only"
													accept=".jpg,.jpeg,.png,.svg,.webp,image/jpeg,image/png,image/svg+xml,image/webp"
													onChange={(e) => {
														handleFileUpload(e.target.files);
														e.target.value = "";
													}}
												/>
											</label>
											<div className="flex min-w-0 flex-1 flex-col gap-2">
												<div className="flex flex-col">
													<span className="text-sm font-medium">Logo</span>
													<span className="text-xs text-muted-foreground">
														{isDataUrl && uploadedFileName
															? uploadedFileName
															: "PNG, JPG, SVG or WEBP, up to 2 MB."}
													</span>
												</div>
												<div className="flex items-center gap-2">
													<Button
														type="button"
														variant="outline"
														size="sm"
														className="h-8"
														asChild
													>
														<label className="cursor-pointer">
															<Upload className="size-3.5" />
															Upload
															<input
																type="file"
																className="sr-only"
																accept=".jpg,.jpeg,.png,.svg,.webp,image/jpeg,image/png,image/svg+xml,image/webp"
																onChange={(e) => {
																	handleFileUpload(e.target.files);
																	e.target.value = "";
																}}
															/>
														</label>
													</Button>
													{field.value && (
														<Button
															type="button"
															variant="ghost"
															size="sm"
															className="h-8 text-muted-foreground"
															onClick={clearLogo}
														>
															<Trash2 />
															Remove
														</Button>
													)}
												</div>
											</div>
										</div>
										{!isDataUrl && (
											<FormControl>
												<Input
													placeholder="Or paste an image URL"
													{...field}
													value={field.value || ""}
													onChange={(e) => {
														uploadCounter.current++;
														setIsUploading(false);
														field.onChange(e);
													}}
												/>
											</FormControl>
										)}
										<FormMessage />
									</FormItem>
								);
							}}
						/>
						<FormField
							control={form.control}
							name="name"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Name</FormLabel>
									<FormControl>
										<Input placeholder="Acme Inc." {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<DialogFooter>
							<Button
								type="button"
								variant="ghost"
								onClick={() => setOpen(false)}
							>
								<X />
								Cancel
							</Button>
							<Button type="submit" isLoading={isPending || isUploading}>
								{organizationId ? <Save /> : <Plus />}
								{organizationId ? "Save changes" : "Create organization"}
							</Button>
						</DialogFooter>
					</form>
				</Form>
			</DialogContent>
		</Dialog>
	);
}
