import type { ServiceType } from "@dokploy/server/db/schema";
import { serviceIconSchema } from "@dokploy/server/utils/project-icon-validation";
import { Loader2, Pencil, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { ServiceBadge } from "~/components/dashboard/project/service-badge";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	FormControl,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";

const IconPicker = lazy(() =>
	import("./icon-picker").then((e) => ({ default: e.IconPicker })),
);

interface Props {
	type: ServiceType;
	value: string;
	onChange: (value: string) => void;
}

/** Has to be rendered by a FormField. */
export const ServiceIconField = ({ type, value, onChange }: Props) => {
	const [isPicking, setIsPicking] = useState(false);
	const isImageData = value.startsWith("data:");
	return (
		<FormItem>
			<FormLabel>Icon</FormLabel>
			<div className="flex items-center gap-3">
				<Dialog open={isPicking} onOpenChange={setIsPicking}>
					<DialogTrigger asChild>
						<button
							type="button"
							aria-label="Choose an icon"
							title="Choose an icon"
							className="group relative rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							<ServiceBadge
								service={{
									type,
									icon: serviceIconSchema.safeParse(value).data,
								}}
								className="size-10 transition-colors group-hover:border-muted-foreground/40 [&>*]:size-5"
							/>
							<span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border border-input bg-popover text-muted-foreground group-hover:text-foreground">
								<Pencil className="size-2.5" />
							</span>
						</button>
					</DialogTrigger>
					<DialogContent className="sm:max-w-xl">
						<DialogHeader>
							<DialogTitle>Choose an icon</DialogTitle>
						</DialogHeader>
						<Suspense
							fallback={
								<div className="flex h-80 items-center justify-center">
									<Loader2 className="size-5 animate-spin text-muted-foreground" />
								</div>
							}
						>
							<IconPicker
								value={value}
								onSelect={(icon) => {
									onChange(icon);
									setIsPicking(false);
								}}
							/>
						</Suspense>
					</DialogContent>
				</Dialog>
				<div className="relative min-w-0 flex-1">
					<FormControl>
						<Input
							className={isImageData ? "pr-11" : undefined}
							placeholder={
								isImageData
									? "Paste a link to replace it"
									: "https://example.com/logo.png"
							}
							value={isImageData ? "" : value}
							onChange={(event) => onChange(event.target.value)}
						/>
					</FormControl>
					{/* A link can be cleared by hand, image data isn't shown as text. */}
					{isImageData && (
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							className="absolute top-1 right-1 size-8 text-muted-foreground"
							aria-label="Use the default icon"
							title="Use the default icon"
							onClick={() => onChange("")}
						>
							<X className="size-3.5" />
						</Button>
					)}
				</div>
			</div>
			<FormMessage />
		</FormItem>
	);
};
