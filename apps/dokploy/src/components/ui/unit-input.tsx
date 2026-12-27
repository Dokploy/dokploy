import { Minus, Plus } from "lucide-react";
import { useState } from "react";

export const MB = 1024 * 1024;
export const NANO_CPU = 1_000_000_000;

// Swarm stores bytes and nano CPUs; people think in MB and CPUs.
export const UnitInput = ({
	value,
	onChange,
	unit,
	factor,
	step,
	placeholder,
	disabled,
}: {
	value?: string;
	onChange: (value: string) => void;
	unit: string;
	factor: number;
	step: number;
	placeholder: string;
	disabled?: boolean;
}) => {
	const current = value ? Number(value) / factor : 0;
	const [draft, setDraft] = useState("");
	const toStored = (next: number) =>
		next <= 0 ? "" : String(Math.round(next * factor));
	const set = (next: number) => onChange(toStored(next));
	const increase = () => set((Math.floor(current / step) + 1) * step);
	const decrease = () => set((Math.ceil(current / step) - 1) * step);
	const typing = draft !== "" && toStored(Number(draft)) === (value ?? "");
	return (
		<div className="flex h-9 items-center rounded-md border has-[:disabled]:opacity-60 border-input bg-card pr-1 focus-within:border-muted-foreground/30">
			<input
				type="number"
				min={0}
				step="any"
				value={typing ? draft : value ? current : ""}
				placeholder={placeholder}
				disabled={disabled}
				onChange={(e) => {
					setDraft(e.target.value);
					set(Number(e.target.value));
				}}
				onBlur={() => setDraft("")}
				onKeyDown={(e) => {
					if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
					e.preventDefault();
					if (e.key === "ArrowUp") increase();
					else decrease();
				}}
				className="h-full min-w-0 flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground/70 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
			/>
			<span className="pr-1.5 text-xs text-muted-foreground">{unit}</span>
			<button
				type="button"
				aria-label={`Decrease by ${step} ${unit}`}
				disabled={disabled || current <= 0}
				onClick={decrease}
				className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
			>
				<Minus className="size-3.5" />
			</button>
			<button
				type="button"
				aria-label={`Increase by ${step} ${unit}`}
				disabled={disabled}
				onClick={increase}
				className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
			>
				<Plus className="size-3.5" />
			</button>
		</div>
	);
};
