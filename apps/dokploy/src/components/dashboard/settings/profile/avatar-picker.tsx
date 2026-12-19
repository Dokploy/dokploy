import { Palette, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "~/components/ui/avatar";
import { ColorPicker } from "~/components/ui/color-picker";
import { getAvatarType, isSolidColorAvatar } from "~/lib/avatar-utils";
import { cn, generateSHA256Hash, getFallbackAvatarInitials } from "~/lib/utils";
import { resizeImage } from "~/utils/image-processing";

const randomImages = Array.from(
	{ length: 12 },
	(_, i) => `/avatars/avatar-${i + 1}.png`,
);

const option =
	"size-12 shrink-0 overflow-hidden rounded-full border transition-colors hover:border-primary";
const selected =
	"border-primary ring-2 ring-primary/40 ring-offset-2 ring-offset-background";

interface Props {
	value: string;
	onChange: (value: string) => void;
	email?: string;
	name: string;
	className?: string;
}

export const AvatarPicker = ({
	value,
	onChange,
	email,
	name,
	className,
}: Props) => {
	const [gravatarHash, setGravatarHash] = useState<string | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	// The picker fires on every drag step; the colour is only saved once it closes.
	const [colorDraft, setColorDraft] = useState<string | null>(null);
	const type = getAvatarType(value);

	useEffect(() => {
		if (email) generateSHA256Hash(email).then(setGravatarHash);
	}, [email]);

	const images = useMemo(
		() =>
			gravatarHash === null
				? randomImages
				: [...randomImages, `https://www.gravatar.com/avatar/${gravatarHash}`],
		[gravatarHash],
	);

	return (
		<div className={cn("flex flex-wrap gap-2", className)}>
			<button
				type="button"
				aria-label="Initials"
				onClick={() => onChange("")}
				className={cn(option, type === "" && selected)}
			>
				<Avatar className="size-full">
					<AvatarFallback>{getFallbackAvatarInitials(name)}</AvatarFallback>
				</Avatar>
			</button>
			<button
				type="button"
				aria-label="Upload image"
				onClick={() => fileInputRef.current?.click()}
				className={cn(
					option,
					"flex items-center justify-center border-dashed bg-muted/50",
					type === "upload" && selected,
				)}
			>
				{value.startsWith("data:") ? (
					// biome-ignore lint/performance/noImgElement: data URL preview
					<img src={value} alt="" className="size-full object-cover" />
				) : (
					<Plus className="size-5 text-muted-foreground" />
				)}
			</button>
			<input
				ref={fileInputRef}
				type="file"
				accept="image/*"
				className="hidden"
				onChange={async (e) => {
					const file = e.target.files?.[0];
					if (!file) return;
					if (file.size > 2 * 1024 * 1024) {
						toast.error("Image size must be less than 2MB");
						return;
					}
					// The avatar is stored inline and returned by user.get on every page, so keep it small.
					try {
						onChange(await resizeImage(file, 256));
					} catch {
						toast.error("Error processing image");
					}
				}}
			/>
			<ColorPicker
				value={
					colorDraft ?? (/^#[0-9a-f]{6}$/i.test(value) ? value : "#3b82f6")
				}
				onChange={setColorDraft}
				onClose={() => {
					if (colorDraft && colorDraft !== value) onChange(colorDraft);
					setColorDraft(null);
				}}
			>
				<button
					type="button"
					aria-label="Solid color"
					className={cn(
						option,
						"flex items-center justify-center",
						(type === "color" || colorDraft) && selected,
					)}
					style={{
						backgroundColor:
							colorDraft ?? (isSolidColorAvatar(value) ? value : undefined),
					}}
				>
					{!colorDraft && !isSolidColorAvatar(value) && (
						<Palette className="size-5 text-muted-foreground" />
					)}
				</button>
			</ColorPicker>
			{images.map((image) => (
				<button
					key={image}
					type="button"
					onClick={() => onChange(image)}
					className={cn(option, value === image && selected)}
				>
					{/* biome-ignore lint/performance/noImgElement: static avatar asset */}
					<img src={image} alt="avatar" className="size-full object-cover" />
				</button>
			))}
		</div>
	);
};
