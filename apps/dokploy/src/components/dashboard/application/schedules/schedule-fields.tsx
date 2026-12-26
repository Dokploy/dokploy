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
				<div className="flex gap-2">
					<FormControl>
						<Input
							placeholder="0 0 * * *"
							className="flex-1 font-mono"
							{...field}
						/>
					</FormControl>
					<Select
						value={
							commonCronExpressions.some((e) => e.value === field.value)
								? field.value
								: ""
						}
						onValueChange={field.onChange}
					>
						<SelectTrigger className="w-36 shrink-0" aria-label="Preset">
							<SelectValue placeholder="Custom" />
						</SelectTrigger>
						<SelectContent>
							{commonCronExpressions.map((expr) => (
								<SelectItem key={expr.value} value={expr.value}>
									{expr.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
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
					<p className="text-xs text-muted-foreground">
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
	<div className="flex items-center justify-between gap-4 px-4 py-2.5">
		<div className="min-w-0">
			<p className="text-sm font-medium">{title}</p>
			{description && (
				<p className="text-xs text-muted-foreground">{description}</p>
			)}
		</div>
		<Switch checked={checked} onCheckedChange={onCheckedChange} />
	</div>
);
