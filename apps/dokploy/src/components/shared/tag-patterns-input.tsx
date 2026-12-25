import { X } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { FormControl } from "~/components/ui/form";
import { Input } from "~/components/ui/input";

interface Props {
	value: string[];
	onChange: (value: string[]) => void;
}

export const splitTagPatterns = (text: string) => {
	const entries = [""];
	let depth = 0;
	for (const char of text) {
		if (char === "," && depth === 0) {
			entries.push("");
			continue;
		}
		if ("{([".includes(char)) depth++;
		if ("})]".includes(char) && depth > 0) depth--;
		entries[entries.length - 1] += char;
	}
	return entries.map((entry) => entry.trim()).filter(Boolean);
};

export const TagPatternsInput = ({ value, onChange }: Props) => {
	const add = (input: HTMLInputElement) => {
		const patterns = splitTagPatterns(input.value);
		input.value = "";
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
