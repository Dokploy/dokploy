import { Pencil, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { Dropzone } from "~/components/ui/dropzone";
import { Input } from "~/components/ui/input";
import { type BundledIcon, bundledIcons } from "~/lib/bundled-icons";
import { api } from "~/utils/api";
import { sanitizeSvg } from "~/utils/sanitize-svg";

interface ShowIconSettingsProps {
	serviceId: string;
	environmentId: string;
	serviceType: "application" | "compose";
	canEdit: boolean;
	icon?: string | null;
	autoIcon?: string | null;
}

const svgToDataUrl = (icon: BundledIcon): string => {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#${icon.hex}"><path d="${icon.path}"/></svg>`;
	return `data:image/svg+xml;base64,${btoa(svg)}`;
};

export const ShowIconSettings = ({
	serviceId,
	environmentId,
	serviceType,
	canEdit,
	icon,
	autoIcon,
}: ShowIconSettingsProps) => {
	const [open, setOpen] = useState(false);
	const [iconSearchQuery, setIconSearchQuery] = useState("");
	const [iconsToShow, setIconsToShow] = useState(24);

	const filteredIcons = useMemo(() => {
		if (!iconSearchQuery) return bundledIcons;
		const q = iconSearchQuery.toLowerCase();
		return bundledIcons.filter(
			(i) =>
				i.title.toLowerCase().includes(q) || i.slug.toLowerCase().includes(q),
		);
	}, [iconSearchQuery]);

	const displayedIcons = filteredIcons.slice(0, iconsToShow);
	const hasMoreIcons = filteredIcons.length > iconsToShow;

	const utils = api.useUtils();
	const { mutateAsync: updateApplication } =
		api.application.update.useMutation();
	const { mutateAsync: updateCompose } = api.compose.update.useMutation();

	const invalidateIcon = () =>
		Promise.all([
			serviceType === "compose"
				? utils.compose.one.invalidate({ composeId: serviceId })
				: utils.application.one.invalidate({ applicationId: serviceId }),
			utils.environment.one.invalidate({ environmentId }),
			utils.overview.services.invalidate(),
			utils.deployment.allCentralized.invalidate(),
		]);
	const refresh = api.project.refreshServiceIcon.useMutation({
		onSuccess: async (result) => {
			if (result === "unavailable") {
				toast.error("Couldn’t check the favicon. Try again later.");
				return;
			}
			await invalidateIcon();
			if (result === "found") {
				toast.success("Favicon updated");
				setOpen(false);
			} else {
				toast.info(
					"No favicon found in the source or on a public service domain.",
				);
			}
		},
		onError: () => toast.error("Couldn’t refresh the favicon"),
	});

	const updateIcon = async (newIcon: string | null) => {
		if (serviceType === "compose") {
			await updateCompose({ composeId: serviceId, icon: newIcon });
		} else {
			await updateApplication({ applicationId: serviceId, icon: newIcon });
		}
		await invalidateIcon();
	};

	useEffect(() => {
		if (open) {
			setIconSearchQuery("");
			setIconsToShow(24);
		}
	}, [open]);

	const handleIconSelect = async (selectedIcon: BundledIcon) => {
		try {
			const dataUrl = svgToDataUrl(selectedIcon);
			await updateIcon(dataUrl);
			toast.success("Icon saved successfully");
			setOpen(false);
		} catch (_error) {
			toast.error("Error saving icon");
		}
	};

	const handleRemoveIcon = async () => {
		try {
			await updateIcon(null);
			toast.success("Automatic icon restored");
			setOpen(false);
		} catch (_error) {
			toast.error("Error removing icon");
		}
	};

	const handleFileUpload = async (files: FileList | null) => {
		if (!files || files.length === 0) return;
		const file = files[0];
		if (!file) return;

		const allowedTypes = [
			"image/jpeg",
			"image/jpg",
			"image/png",
			"image/svg+xml",
		];
		const fileExtension = file.name.split(".").pop()?.toLowerCase();
		const allowedExtensions = ["jpg", "jpeg", "png", "svg"];

		if (
			!allowedTypes.includes(file.type) &&
			!allowedExtensions.includes(fileExtension || "")
		) {
			toast.error("Only JPG, JPEG, PNG, and SVG files are allowed");
			return;
		}

		if (file.size > 2 * 1024 * 1024) {
			toast.error("Image size must be less than 2MB");
			return;
		}

		const isSvg = file.type === "image/svg+xml" || fileExtension === "svg";

		if (isSvg) {
			const text = await file.text();
			const sanitizedDataUrl = sanitizeSvg(text);
			if (!sanitizedDataUrl) {
				toast.error("Invalid SVG file");
				return;
			}
			try {
				await updateIcon(sanitizedDataUrl);
				toast.success("Icon saved!");
				setOpen(false);
			} catch (_error) {
				toast.error("Error saving icon");
			}
			return;
		}

		const reader = new FileReader();
		reader.onload = async (event) => {
			const result = event.target?.result as string;
			try {
				await updateIcon(result);
				toast.success("Icon saved!");
				setOpen(false);
			} catch (_error) {
				toast.error("Error saving icon");
			}
		};
		reader.readAsDataURL(file);
	};

	const preview = (
		<ServiceTypeIcon
			type={serviceType}
			icon={icon}
			autoIcon={autoIcon}
			className="size-6 text-muted-foreground"
			imageClassName="size-8"
		/>
	);
	if (!canEdit) return preview;

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<button
					type="button"
					aria-label="Change service icon"
					className="relative group flex items-center justify-center"
				>
					{preview}
					<div className="absolute inset-0 flex items-center justify-center bg-black/50 rounded opacity-0 group-hover:opacity-100 transition-opacity">
						<Pencil className="h-3 w-3 text-white" />
					</div>
				</button>
			</DialogTrigger>
			<DialogContent className="max-w-2xl">
				<DialogHeader>
					<DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
						Change Icon
						{icon ? (
							<Button
								variant="ghost"
								size="sm"
								onClick={handleRemoveIcon}
								className="text-muted-foreground"
							>
								<X className="size-4 mr-1" />
								Remove custom icon
							</Button>
						) : (
							<Button
								variant="ghost"
								size="sm"
								disabled={refresh.isPending}
								onClick={() => refresh.mutate({ serviceType, serviceId })}
							>
								<RefreshCw
									className={
										refresh.isPending ? "size-4 animate-spin" : "size-4"
									}
								/>
								{refresh.isPending ? "Checking…" : "Refresh favicon"}
							</Button>
						)}
					</DialogTitle>
					<DialogDescription>
						{icon
							? "Remove the custom icon to use the service’s favicon when available."
							: "Dokploy checks for a favicon after each deployment. Choose an icon below to override it."}
					</DialogDescription>
				</DialogHeader>

				<div className="space-y-4">
					<div className="relative">
						<Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
						<Input
							placeholder="Search icons (e.g. react, vue, docker)..."
							value={iconSearchQuery}
							onChange={(e) => setIconSearchQuery(e.target.value)}
							className="pl-9"
						/>
					</div>

					<div className="max-h-[300px] overflow-y-auto border rounded-lg p-4">
						{displayedIcons.length === 0 ? (
							<div className="text-center py-8 text-sm text-muted-foreground">
								No icons found
							</div>
						) : (
							<>
								<div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
									{displayedIcons.map((i) => (
										<button
											type="button"
											key={i.slug}
											onClick={() => handleIconSelect(i)}
											className="flex flex-col items-center gap-1.5 p-2 rounded-lg border hover:border-primary hover:bg-muted transition-colors group"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												viewBox="0 0 24 24"
												className="size-7 group-hover:scale-110 transition-transform"
												fill={`#${i.hex}`}
											>
												<path d={i.path} />
											</svg>
											<span className="text-[10px] text-muted-foreground capitalize truncate w-full text-center">
												{i.title}
											</span>
										</button>
									))}
								</div>
								{hasMoreIcons && (
									<div className="flex justify-center mt-3">
										<Button
											variant="outline"
											size="sm"
											onClick={() => setIconsToShow((prev) => prev + 24)}
										>
											Load More ({filteredIcons.length - iconsToShow} remaining)
										</Button>
									</div>
								)}
							</>
						)}
					</div>

					<div className="relative pt-3 border-t">
						<p className="text-sm text-muted-foreground text-center mb-3">
							or upload a custom icon
						</p>
						<Dropzone
							dropMessage="Drag & drop an icon or click to upload"
							accept=".jpg,.jpeg,.png,.svg,image/jpeg,image/png,image/svg+xml"
							onChange={handleFileUpload}
							classNameWrapper="border-2 border-dashed border-border hover:border-primary bg-muted/30 hover:bg-muted/50 transition-all rounded-lg"
						/>
						<div className="mt-2 text-center text-xs text-muted-foreground">
							Supported formats: JPG, JPEG, PNG, SVG (max 2MB)
						</div>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
