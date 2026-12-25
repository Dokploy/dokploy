import { ListFilter, SearchIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import type { ListProps } from "./services-page";

const CHIP =
	"flex h-9 items-center gap-1.5 rounded-md border px-3 font-sans text-[11px] uppercase tracking-[0.08em] transition-colors";
const CHIP_OFF =
	"border-input text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground";
const CHIP_ON = "border-border bg-foreground/10 text-foreground";

interface Props extends ListProps {
	placeholder?: string;
	statuses?: { value?: string; label: string; count?: number }[];
	filters?: {
		key: "status" | "project" | "type" | "server" | "destination" | "service";
		label: string;
		all: string;
		options: { value: string; label: string }[];
	}[];
}

export const SearchBox = ({
	search,
	onSearchChange,
	placeholder,
	className,
}: ListProps & { placeholder: string; className?: string }) => (
	<div className={cn("relative w-full max-w-xs", className)}>
		<Input
			value={search.q ?? ""}
			onChange={(e) => onSearchChange({ q: e.target.value || undefined })}
			placeholder={placeholder}
			aria-label={placeholder}
			className="pl-9"
		/>
		<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground/70" />
	</div>
);

export const ListFilters = ({
	search,
	onSearchChange,
	placeholder,
	statuses = [],
	filters = [],
}: Props) => {
	const activeCount = filters.filter(({ key }) => search[key]).length;

	return (
		<div className="flex flex-wrap items-center gap-2">
			{placeholder && (
				<SearchBox
					search={search}
					onSearchChange={onSearchChange}
					placeholder={placeholder}
					className={
						statuses.length === 0
							? "max-sm:w-auto max-sm:max-w-none max-sm:flex-1"
							: undefined
					}
				/>
			)}
			{statuses.map(({ value, label, count }) => (
				<button
					key={label}
					type="button"
					aria-pressed={search.status === value}
					onClick={() => onSearchChange({ status: value })}
					className={cn(CHIP, search.status === value ? CHIP_ON : CHIP_OFF)}
				>
					{label}
					{count !== undefined && (
						<span className="tabular-nums opacity-60">{count}</span>
					)}
				</button>
			))}
			{filters.length > 0 && (
				<Popover>
					<PopoverTrigger asChild>
						<button
							type="button"
							className={cn(CHIP, activeCount > 0 ? CHIP_ON : CHIP_OFF)}
						>
							<ListFilter className="size-3.5" />
							Filter
							{activeCount > 0 && (
								<span className="tabular-nums">· {activeCount}</span>
							)}
						</button>
					</PopoverTrigger>
					<PopoverContent className="flex w-72 flex-col gap-4" align="start">
						{filters.map(({ key, label, all, options }) => (
							<div key={key} className="flex flex-col gap-1.5">
								<Label htmlFor={`filter-${key}`}>{label}</Label>
								<Select
									value={search[key] ?? "all"}
									onValueChange={(value) =>
										onSearchChange({
											[key]: value === "all" ? undefined : value,
										})
									}
								>
									<SelectTrigger id={`filter-${key}`} className="w-full">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="all">{all}</SelectItem>
										{options.map((option) => (
											<SelectItem key={option.value} value={option.value}>
												{option.label}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						))}
						{activeCount > 0 && (
							<Button
								variant="ghost"
								size="sm"
								onClick={() =>
									onSearchChange(
										Object.fromEntries(
											filters.map(({ key }) => [key, undefined]),
										),
									)
								}
							>
								Clear filters
							</Button>
						)}
					</PopoverContent>
				</Popover>
			)}
		</div>
	);
};
