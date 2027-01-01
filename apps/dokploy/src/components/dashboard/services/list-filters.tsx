import { ListFilter, SearchIcon, X } from "lucide-react";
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
const CHIP_ON = "border-muted-foreground/40 bg-foreground/10 text-foreground";

interface Props extends ListProps {
	placeholder?: string;
	statuses: { value?: string; label: string; count?: number }[];
	filters?: {
		key: "project" | "type" | "server" | "destination" | "service";
		label: string;
		all: string;
		options: { value: string; label: string }[];
	}[];
}

export const SearchBox = ({
	search,
	onSearchChange,
	placeholder,
}: ListProps & { placeholder: string }) => (
	<div className="relative w-full min-w-0 sm:max-w-xs">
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
	statuses,
	filters = [],
}: Props) => {
	const activeCount = filters.filter(({ key }) => search[key]).length;
	const activeStatus = statuses.find(
		({ value }) => value && value === search.status,
	);

	return (
		<div className="flex items-center gap-2 max-sm:flex-wrap">
			{placeholder && (
				<SearchBox
					search={search}
					onSearchChange={onSearchChange}
					placeholder={placeholder}
				/>
			)}
			<Select
				value={search.status ?? "all"}
				onValueChange={(value) =>
					onSearchChange({ status: value === "all" ? undefined : value })
				}
			>
				<SelectTrigger
					// Its own slot keeps the form field styles off, so it matches the Filter button.
					data-slot="status-filter"
					size="sm"
					aria-label="Status"
					className={cn(
						CHIP,
						"min-w-0 flex-1 px-3 sm:w-36 sm:flex-none",
						placeholder && "sm:ml-auto",
						activeStatus
							? [CHIP_ON, "dark:bg-foreground/10 dark:hover:bg-foreground/10"]
							: [CHIP_OFF, "dark:bg-transparent dark:hover:bg-transparent"],
					)}
				>
					<span className="truncate">{activeStatus?.label ?? "Status"}</span>
				</SelectTrigger>
				<SelectContent>
					{statuses.map(({ value, label, count }) => (
						<SelectItem key={label} value={value ?? "all"}>
							{label}
							{count !== undefined && (
								<span className="tabular-nums text-muted-foreground">
									{count}
								</span>
							)}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			{filters.length > 0 && (
				<Popover>
					<PopoverTrigger asChild>
						<button
							type="button"
							className={cn(
								CHIP,
								"max-sm:flex-1 sm:flex-none",
								activeCount > 0 ? CHIP_ON : CHIP_OFF,
							)}
						>
							<ListFilter className="size-3.5" />
							Filter
							{activeCount > 0 && (
								<span className="tabular-nums">· {activeCount}</span>
							)}
						</button>
					</PopoverTrigger>
					<PopoverContent
						className="flex w-72 flex-col gap-4"
						align={placeholder ? "end" : "start"}
						collisionPadding={16}
					>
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
								variant="outline"
								className="w-full"
								onClick={() =>
									onSearchChange({
										project: undefined,
										type: undefined,
										server: undefined,
										destination: undefined,
										service: undefined,
									})
								}
							>
								<X className="size-4" />
								Clear filters
							</Button>
						)}
					</PopoverContent>
				</Popover>
			)}
		</div>
	);
};
