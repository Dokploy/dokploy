import type { ServiceType } from "@dokploy/server/db/schema";
import { serviceIconSchema } from "@dokploy/server/utils/project-icon-validation";
import { X } from "lucide-react";
import { ServiceBadge } from "~/components/dashboard/project/service-badge";
import { Button } from "~/components/ui/button";
import {
	FormControl,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";

interface Props {
	type: ServiceType;
	value: string;
	onChange: (value: string) => void;
}

/** Has to be rendered by a FormField. */
export const ServiceIconField = ({ type, value, onChange }: Props) => {
	const isImageData = value.startsWith("data:");
	return (
		<FormItem>
			<FormLabel>Icon</FormLabel>
			<div className="flex items-center gap-3">
				<ServiceBadge
					service={{ type, icon: serviceIconSchema.safeParse(value).data }}
					className="size-10 [&>*]:size-5"
				/>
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
