import { RefreshCw } from "lucide-react";
import type { Control } from "react-hook-form";
import { Button } from "~/components/ui/button";
import {
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";

export const commonCronExpressions = [
	{ label: "Every minute", value: "* * * * *" },
	{ label: "Every 15 min", value: "*/15 * * * *" },
	{ label: "Hourly", value: "0 * * * *" },
	{ label: "Daily", value: "0 0 * * *" },
	{ label: "Weekdays", value: "0 0 * * 1-5" },
	{ label: "Weekly", value: "0 0 * * 0" },
	{ label: "Monthly", value: "0 0 1 * *" },
];

export const ScheduleFormField = ({
	name,
	formControl,
}: {
	name: string;
	formControl: Control<any>;
}) => (
	<FormField
		control={formControl}
		name={name}
		render={({ field }) => (
			<FormItem>
				<FormLabel>Schedule</FormLabel>
				<div className="flex flex-wrap gap-1.5">
					{commonCronExpressions.map((expr) => (
						<button
							key={expr.value}
							type="button"
							onClick={() => field.onChange(expr.value)}
							className={cn(
								"h-7 rounded-md border px-2.5 text-xs transition-colors",
								field.value === expr.value
									? "border-v2-border-strong bg-v2-row text-v2-text"
									: "border-v2-line-2 text-v2-muted hover:bg-v2-hover hover:text-v2-text",
							)}
						>
							{expr.label}
						</button>
					))}
				</div>
				<FormControl>
					<Input
						placeholder="0 0 * * *  (minute hour day month weekday)"
						className="font-mono"
						{...field}
					/>
				</FormControl>
				<FormMessage />
			</FormItem>
		)}
	/>
);

export const ComposeServiceField = ({
	formControl,
	services,
	isLoading,
	error,
	onRefresh,
}: {
	formControl: Control<any>;
	services?: string[];
	isLoading: boolean;
	error?: { message: string } | null;
	onRefresh: () => void;
}) => (
	<FormField
		control={formControl}
		name="serviceName"
		render={({ field }) => (
			<FormItem>
				<FormLabel>Service</FormLabel>
				<div className="flex gap-2">
					<Select onValueChange={field.onChange} value={field.value || ""}>
						<FormControl>
							<SelectTrigger>
								<SelectValue placeholder="Select a service" />
							</SelectTrigger>
						</FormControl>
						<SelectContent>
							{services?.length ? (
								services.map((service) => (
									<SelectItem value={service} key={service}>
										{service}
									</SelectItem>
								))
							) : (
								<SelectItem value="none" disabled>
									No services
								</SelectItem>
							)}
						</SelectContent>
					</Select>
					<Button
						type="button"
						variant="outline"
						size="icon"
						className="shrink-0"
						aria-label="Load services from the repository"
						title="Load services from the repository"
						onClick={onRefresh}
						disabled={isLoading}
					>
						<RefreshCw className={cn("size-4", isLoading && "animate-spin")} />
					</Button>
				</div>
				{error && (
					<p className="text-xs text-v2-muted">
						Couldn't read services from the last deploy. Use refresh to load
						them from the repository.
					</p>
				)}
				<FormMessage />
			</FormItem>
		)}
	/>
);

export const SwitchRow = ({
	title,
	description,
	checked,
	onCheckedChange,
}: {
	title: string;
	description?: string;
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
}) => (
	<div className="flex items-center justify-between gap-4 px-4 py-3">
		<div className="min-w-0">
			<p className="text-sm font-medium">{title}</p>
			{description && <p className="text-xs text-v2-muted">{description}</p>}
		</div>
		<Switch checked={checked} onCheckedChange={onCheckedChange} />
	</div>
);
