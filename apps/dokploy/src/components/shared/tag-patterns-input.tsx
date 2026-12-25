import { X } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { FormControl } from "~/components/ui/form";
import { Input } from "~/components/ui/input";

interface Props {
	value: string[];
	onChange: (value: string[]) => void;
}

export const TagPatternsInput = ({ value, onChange }: Props) => {
	const add = (input: HTMLInputElement) => {
		const text = input.value;
		input.value = "";
		const entries = /[{([]/.test(text) ? [text] : text.split(",");
		const patterns = entries.map((entry) => entry.trim()).filter(Boolean);
		if (patterns.length > 0) onChange([...new Set([...value, ...patterns])]);
	};

	return (
		<>
			{value.length > 0 && (
				<div className="flex flex-wrap gap-2">
					{value.map((pattern) => (
						<Badge
							key={pattern}
							variant="secondary"
							className="flex items-center gap-1"
						>
							{pattern}
							<button
								type="button"
								aria-label={`Remove ${pattern}`}
								className="inline-flex items-center focus-visible:ring-2"
								onClick={() =>
									onChange(value.filter((current) => current !== pattern))
								}
							>
								<X className="size-3 cursor-pointer hover:text-destructive" />
							</button>
						</Badge>
					))}
				</div>
			)}
			<FormControl>
				<Input
					placeholder="Type a pattern and press Enter (e.g., go-*, v1.*)"
					onBlur={(event) => add(event.currentTarget)}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						add(event.currentTarget);
					}}
				/>
			</FormControl>
		</>
	);
};
