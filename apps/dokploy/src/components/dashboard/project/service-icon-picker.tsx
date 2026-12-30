import { Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Dropzone } from "~/components/ui/dropzone";
import { type BundledIcon, bundledIcons } from "~/lib/bundled-icons";
import { resizeImage } from "~/utils/image-processing";
import { sanitizeSvg } from "~/utils/sanitize-svg";

const MAX_SIZE = 2 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/svg+xml"];

const toDataUrl = ({ hex, path }: BundledIcon) =>
	`data:image/svg+xml;base64,${btoa(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#${hex}"><path d="${path}"/></svg>`,
	)}`;

const canRender = (src: string) =>
	new Promise<boolean>((resolve) => {
		const img = new Image();
		img.onload = () => resolve(true);
		img.onerror = () => resolve(false);
		img.src = src;
	});

const readSvg = async (file: File) => {
	const svg = sanitizeSvg(await file.text());
	// sanitizeSvg keeps plain text, so a file that is not an SVG still gets here.
	return svg && (await canRender(svg)) ? svg : null;
};

interface Props {
	disabled: boolean;
	onSelect: (icon: string) => void;
}

export const ServiceIconPicker = ({ disabled, onSelect }: Props) => {
	const [query, setQuery] = useState("");
	const q = query.trim().toLowerCase();
	const icons = bundledIcons.filter(
		({ title, slug }) => title.toLowerCase().includes(q) || slug.includes(q),
	);

	const upload = async (files: FileList | null) => {
		const file = files?.[0];
		if (!file) return;
		if (!ACCEPTED_TYPES.includes(file.type)) {
			toast.error("Only PNG, JPG and SVG files are allowed");
			return;
		}
		if (file.size > MAX_SIZE) {
			toast.error("The image must be 2 MB or smaller");
			return;
		}
		const icon = await (file.type === "image/svg+xml"
			? readSvg(file)
			: resizeImage(file, 256)
		).catch(() => null);
		if (!icon) {
			toast.error("This file is not a valid image");
			return;
		}
		// The server limits the encoded icon, which is larger than the file.
		if (icon.length > MAX_SIZE) {
			toast.error("This SVG is too large, use one under 1.5 MB");
			return;
		}
		onSelect(icon);
	};

	return (
		<div className="flex flex-col gap-4">
			<label className="app-field flex h-9 items-center gap-2.5 border px-3">
				<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
				<input
					type="search"
					aria-label="Search icons"
					placeholder="Search icons"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
				/>
			</label>
			<div className="h-64 overflow-y-auto rounded-lg border border-border p-2">
				{icons.length === 0 ? (
					<p className="py-10 text-center text-sm text-muted-foreground">
						No icons match "{query}".
					</p>
				) : (
					<div className="grid grid-cols-4 gap-1 sm:grid-cols-6">
						{icons.map((icon) => (
							<button
								key={icon.slug}
								type="button"
								title={icon.title}
								disabled={disabled}
								onClick={() => onSelect(toDataUrl(icon))}
								className="flex min-w-0 flex-col items-center gap-1.5 rounded-md p-2 transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
							>
								<svg
									viewBox="0 0 24 24"
									fill={`#${icon.hex}`}
									className="size-6"
									aria-hidden
								>
									<path d={icon.path} />
								</svg>
								<span className="w-full truncate text-center text-xs text-muted-foreground">
									{icon.title}
								</span>
							</button>
						))}
					</div>
				)}
			</div>
			<Dropzone
				dropMessage="Drop an image here or click to browse"
				hint="PNG, JPG or SVG, up to 2 MB"
				accept={ACCEPTED_TYPES.join(",")}
				disabled={disabled}
				onChange={upload}
			/>
		</div>
	);
};
