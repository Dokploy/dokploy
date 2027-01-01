import { Search } from "lucide-react";
import { useState } from "react";
import { Input } from "~/components/ui/input";
import { bundledIcons, toIconUrl } from "~/lib/bundled-icons";
import { cn } from "~/lib/utils";

const ICONS = bundledIcons.map((icon) => ({ ...icon, url: toIconUrl(icon) }));

interface Props {
	value: string;
	onSelect: (value: string) => void;
}

export const IconPicker = ({ value, onSelect }: Props) => {
	const [search, setSearch] = useState("");
	const query = search.trim().toLowerCase();
	const icons = ICONS.filter(
		(icon) =>
			icon.title.toLowerCase().includes(query) || icon.slug.includes(query),
	);

	return (
		<>
			<div className="relative">
				<Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
				<Input
					value={search}
					onChange={(event) => setSearch(event.target.value)}
					placeholder="Search icons…"
					aria-label="Search icons"
					className="pl-9"
				/>
			</div>
			<div className="h-80 overflow-y-auto">
				{icons.length === 0 ? (
					<p className="py-10 text-center text-sm text-muted-foreground">
						No icons match "{search.trim()}".
					</p>
				) : (
					<div className="grid grid-cols-4 gap-2 p-0.5 sm:grid-cols-6">
						{icons.map((icon) => (
							<button
								key={icon.slug}
								type="button"
								title={icon.title}
								aria-pressed={icon.url === value}
								onClick={() => onSelect(icon.url)}
								className={cn(
									"flex min-w-0 flex-col items-center gap-2 rounded-lg border px-1.5 py-3 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
									icon.url === value && "border-foreground/40 bg-muted",
								)}
							>
								<img src={icon.url} alt="" className="size-7" />
								<span className="w-full truncate text-center text-[11px] text-muted-foreground">
									{icon.title}
								</span>
							</button>
						))}
					</div>
				)}
			</div>
		</>
	);
};
