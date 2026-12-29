import { Minus, Plus } from "lucide-react";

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
	label,
	disabled,
}: {
	value?: string;
	onChange: (value: string) => void;
	unit: string;
	factor: number;
	step: number;
	placeholder: string;
	label?: string;
	disabled?: boolean;
}) => {
	const current = value ? Number(value) / factor : 0;
	const set = (next: number) =>
		onChange(next <= 0 ? "" : String(Math.round(next * factor)));
	return (
		<div className="flex h-9 items-center rounded-md border has-[input:disabled]:opacity-60 border-input bg-card pr-1 focus-within:border-muted-foreground/30">
			<input
				type="number"
				min={0}
				step={step}
				value={value ? current : ""}
				placeholder={placeholder}
				aria-label={label}
				disabled={disabled}
				onChange={(e) =>
					e.target.value === "" ? onChange("") : set(Number(e.target.value))
				}
				className="h-full min-w-0 flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
			/>
			<span className="pr-1.5 text-xs text-muted-foreground">{unit}</span>
			<button
				type="button"
				aria-label={`Decrease by ${step} ${unit}`}
				disabled={disabled || current <= 0}
				onClick={() => set(current - step)}
				className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
			>
				<Minus className="size-3.5" />
			</button>
			<button
				type="button"
				aria-label={`Increase by ${step} ${unit}`}
				disabled={disabled}
				onClick={() => set(current + step)}
				className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
			>
				<Plus className="size-3.5" />
			</button>
		</div>
	);
};
