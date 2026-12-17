import {
	DEFAULT_ORGANIZATION_MEMBERSHIP_LIMIT,
	MAX_ORGANIZATION_MEMBERSHIP_LIMIT,
} from "@dokploy/server/utils/organization-membership-limit";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";

import { ImageIcon, PenBoxIcon, Plus, Upload, X } from "lucide-react";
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
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { resizeImage } from "~/utils/image-processing";
import { sanitizeSvg } from "~/utils/sanitize-svg";

const organizationSchema = z.object({
	name: z.string().min(1, {
		message: "Organization name is required",
	}),
	logo: z.string().optional(),
	membershipLimit: z.coerce
		.number({ message: "Member limit must be a number" })
		.int({ message: "Member limit must be a whole number" })
		.min(1, { message: "Member limit must be at least 1" })
		.max(MAX_ORGANIZATION_MEMBERSHIP_LIMIT, {
			message: "Member limit is too large",
		}),
});

type OrganizationFormInput = z.input<typeof organizationSchema>;
type OrganizationFormValues = z.output<typeof organizationSchema>;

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
	const [isDragging, setIsDragging] = useState(false);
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

	const form = useForm<OrganizationFormInput, unknown, OrganizationFormValues>({
		resolver: zodResolver(organizationSchema),
		defaultValues: {
			name: "",
			logo: "",
			membershipLimit: DEFAULT_ORGANIZATION_MEMBERSHIP_LIMIT,
		},
	});

	useEffect(() => {
		if (organization) {
			uploadCounter.current++;
			setIsUploading(false);
			form.reset({
				name: organization.name,
				logo: organization.logo || "",
				membershipLimit: organization.membershipLimit,
			});
			setUploadedFileName(null);
		}
	}, [organization, form]);

	const onSubmit = async (values: OrganizationFormValues) => {
		if (isUploading) return;
		await mutateAsync({
			name: values.name,
			logo: values.logo,
			membershipLimit: values.membershipLimit,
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
						{organizationId ? "Edit organization" : "New organization"}
					</DialogTitle>
					<DialogDescription>
						{organizationId
							? "Name and logo shown across Dokploy, and the member limit."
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
									<FormItem className="gap-2">
										<FormLabel>Logo</FormLabel>
										<div className="flex items-center gap-3">
											<div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
												{field.value ? (
													<img
														src={field.value}
														alt="Logo preview"
														className="size-full object-cover"
													/>
												) : (
													<span className="text-sm font-semibold text-muted-foreground">
														{form.watch("name")?.charAt(0).toUpperCase() || (
															<ImageIcon className="size-4" />
														)}
													</span>
												)}
											</div>
											{isDataUrl ? (
												<div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-input px-3 text-sm dark:bg-input/30">
													<span className="flex-1 truncate">
														{uploadedFileName ?? "Uploaded image"}
													</span>
													<button
														type="button"
														aria-label="Remove logo"
														onClick={clearLogo}
														className="text-muted-foreground hover:text-foreground"
													>
														<X className="size-4" />
													</button>
												</div>
											) : (
												<FormControl>
													<Input
														placeholder="https://example.com/logo.png"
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
										</div>
										<label
											onDragOver={(e) => {
												e.preventDefault();
												setIsDragging(true);
											}}
											onDragLeave={() => setIsDragging(false)}
											onDrop={(e) => {
												e.preventDefault();
												setIsDragging(false);
												handleFileUpload(e.dataTransfer.files);
											}}
											className={cn(
												"flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-input px-4 py-6 text-center transition-colors hover:border-muted-foreground/50 hover:bg-muted/40",
												isDragging && "border-foreground bg-muted/60",
											)}
										>
											<Upload className="size-5 text-muted-foreground" />
											<span className="text-sm">
												Drag and drop an image, or{" "}
												<span className="font-medium underline underline-offset-4">
													browse
												</span>
											</span>
											<span className="text-xs text-muted-foreground">
												PNG, JPG, SVG or WEBP, up to 2 MB.
											</span>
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
										<FormMessage />
									</FormItem>
								);
							}}
						/>
						<FormField
							control={form.control}
							name="membershipLimit"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Member limit</FormLabel>
									<FormControl>
										<Input
											type="number"
											min={1}
											step={1}
											{...field}
											value={field.value as number | string}
										/>
									</FormControl>
									<FormDescription>
										Maximum number of members this organization can have. If you
										set it below the current count, existing members stay, but
										no one new can join until the count drops below the limit.
									</FormDescription>
									<FormMessage />
								</FormItem>
							)}
						/>
						<DialogFooter>
							<Button
								type="button"
								variant="secondary"
								onClick={() => setOpen(false)}
							>
								Cancel
							</Button>
							<Button type="submit" isLoading={isPending || isUploading}>
								{!organizationId && <Plus />}
								{organizationId ? "Save changes" : "Create organization"}
							</Button>
						</DialogFooter>
					</form>
				</Form>
			</DialogContent>
		</Dialog>
	);
}
