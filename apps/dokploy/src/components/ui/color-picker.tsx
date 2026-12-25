import { Check } from "lucide-react";
import {
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useState,
} from "react";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";

interface Hsv {
	h: number;
	s: number;
	v: number;
}

const PRESETS = [
	"#ef4444",
	"#f97316",
	"#eab308",
	"#22c55e",
	"#14b8a6",
	"#3b82f6",
	"#8b5cf6",
	"#ec4899",
];

const HEX = /^#[0-9a-f]{6}$/i;

const clamp = (n: number) => Math.min(1, Math.max(0, n));

const hexToHsv = (hex: string): Hsv => {
	const n = Number.parseInt(hex.slice(1), 16);
	const r = (n >> 16) / 255;
	const g = ((n >> 8) & 255) / 255;
	const b = (n & 255) / 255;
	const max = Math.max(r, g, b);
	const d = max - Math.min(r, g, b);
	let h = 0;
	if (d) {
		if (max === r) h = ((g - b) / d) % 6;
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
	}
	return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
};

const hsvToHex = ({ h, s, v }: Hsv) => {
	const channel = (n: number) => {
		const k = (n + h / 60) % 6;
		const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
		return Math.round(value * 255)
			.toString(16)
			.padStart(2, "0");
	};
	return `#${channel(5)}${channel(3)}${channel(1)}`;
};

interface Props {
	value: string;
	onChange: (hex: string) => void;
	/** Called once when the picker closes, for callers that should not act on every drag step. */
	onClose?: () => void;
	/** The element that opens the picker. */
	children: ReactNode;
	align?: "start" | "center" | "end";
}

function ColorPicker({
	value,
	onChange,
	onClose,
	children,
	align = "start",
}: Props) {
	const valid = HEX.test(value);
	// Kept beside the hex value: hue and saturation cannot be recovered from a grey or black hex.
	const [hsv, setHsv] = useState<Hsv>(() =>
		valid ? hexToHsv(value) : { h: 217, s: 0.76, v: 0.96 },
	);
	const [draft, setDraft] = useState(value);

	useEffect(() => {
		setDraft(value);
		if (HEX.test(value) && hsvToHex(hsv) !== value.toLowerCase()) {
			setHsv(hexToHsv(value));
		}
		// hsv is deliberately left out: this only follows changes made outside the picker.
	}, [value]);

	const update = (next: Hsv) => {
		setHsv(next);
		onChange(hsvToHex(next));
	};

	const drag =
		(apply: (x: number, y: number) => void) =>
		(e: PointerEvent<HTMLDivElement>) => {
			if (e.type === "pointerdown") {
				e.currentTarget.setPointerCapture(e.pointerId);
			} else if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
				return;
			}
			const rect = e.currentTarget.getBoundingClientRect();
			apply(
				clamp((e.clientX - rect.left) / rect.width),
				clamp((e.clientY - rect.top) / rect.height),
			);
		};

	const pickShade = drag((x, y) => update({ ...hsv, s: x, v: 1 - y }));
	const pickHue = drag((x) => update({ ...hsv, h: x * 360 }));

	const shadeKeys = (e: KeyboardEvent) => {
		const step = e.shiftKey ? 0.1 : 0.02;
		const move: Record<string, Partial<Hsv>> = {
			ArrowLeft: { s: clamp(hsv.s - step) },
			ArrowRight: { s: clamp(hsv.s + step) },
			ArrowUp: { v: clamp(hsv.v + step) },
			ArrowDown: { v: clamp(hsv.v - step) },
		};
		const next = move[e.key];
		if (!next) return;
		e.preventDefault();
		update({ ...hsv, ...next });
	};

	const hueKeys = (e: KeyboardEvent) => {
		const step = e.shiftKey ? 30 : 5;
		const delta =
			e.key === "ArrowLeft" || e.key === "ArrowDown"
				? -step
				: e.key === "ArrowRight" || e.key === "ArrowUp"
					? step
					: 0;
		if (!delta) return;
		e.preventDefault();
		update({ ...hsv, h: Math.min(360, Math.max(0, hsv.h + delta)) });
	};

	const hex = hsvToHex(hsv);
	const thumb =
		"pointer-events-none absolute size-3.5 -translate-x-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.4)]";

	return (
		<Popover onOpenChange={(open) => !open && onClose?.()}>
			<PopoverTrigger asChild>{children}</PopoverTrigger>
			<PopoverContent align={align} className="w-60 gap-3 p-3">
				<div
					role="slider"
					tabIndex={0}
					aria-label="Saturation and brightness"
					aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
					aria-valuenow={Math.round(hsv.s * 100)}
					onPointerDown={pickShade}
					onPointerMove={pickShade}
					onKeyDown={shadeKeys}
					className="relative h-32 cursor-crosshair touch-none rounded-md ring-1 ring-foreground/10 outline-none ring-inset focus-visible:ring-2 focus-visible:ring-ring"
					style={{
						backgroundColor: `hsl(${hsv.h} 100% 50%)`,
						backgroundImage:
							"linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
					}}
				>
					<span
						className={cn(thumb, "-translate-y-1/2")}
						style={{
							left: `${hsv.s * 100}%`,
							top: `${(1 - hsv.v) * 100}%`,
							backgroundColor: hex,
						}}
					/>
				</div>
				<div
					role="slider"
					tabIndex={0}
					aria-label="Hue"
					aria-valuemin={0}
					aria-valuemax={360}
					aria-valuenow={Math.round(hsv.h)}
					onPointerDown={pickHue}
					onPointerMove={pickHue}
					onKeyDown={hueKeys}
					className="relative mx-[7px] h-2.5 cursor-pointer touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover"
					style={{
						backgroundImage:
							"linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
					}}
				>
					<span
						className={cn(thumb, "top-1/2 -translate-y-1/2")}
						style={{
							left: `${(hsv.h / 360) * 100}%`,
							backgroundColor: `hsl(${hsv.h} 100% 50%)`,
						}}
					/>
				</div>
				<div className="flex flex-wrap gap-1.5">
					{PRESETS.map((preset) => (
						<button
							key={preset}
							type="button"
							aria-label={preset}
							onClick={() => {
								setHsv(hexToHsv(preset));
								onChange(preset);
							}}
							className="flex size-5 items-center justify-center rounded-full ring-1 ring-foreground/15 outline-none ring-inset focus-visible:ring-2 focus-visible:ring-ring"
							style={{ backgroundColor: preset }}
						>
							{hex === preset && <Check className="size-3 text-white" />}
						</button>
					))}
				</div>
				<label className="flex h-8 items-center gap-2 rounded-md border border-input bg-background px-2 focus-within:border-ring">
					<span
						aria-hidden
						className="size-4 flex-none rounded-sm ring-1 ring-foreground/15 ring-inset"
						style={{ backgroundColor: hex }}
					/>
					<span className="sr-only">Hex color</span>
					<input
						value={draft}
						spellCheck={false}
						maxLength={7}
						onChange={(e) => {
							const next = e.target.value.trim();
							setDraft(next);
							if (HEX.test(next)) {
								setHsv(hexToHsv(next));
								onChange(next.toLowerCase());
							}
						}}
						onBlur={() => setDraft(hex)}
						className="min-w-0 flex-1 bg-transparent font-mono text-xs uppercase outline-none"
					/>
				</label>
			</PopoverContent>
		</Popover>
	);
}

export { ColorPicker };
