import { Loader2, Pencil } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { api } from "~/utils/api";
import { ServiceBadge } from "./service-badge";
import type { CanvasService } from "./services";

// The bundled icons are over 100 kB, so they load only when the dialog opens.
const ServiceIconPicker = lazy(() =>
	import("./service-icon-picker").then((m) => ({
		default: m.ServiceIconPicker,
	})),
);

export const ServiceIconEditor = ({ service }: { service: CanvasService }) => {
	const [open, setOpen] = useState(false);
	const [isReading, setIsReading] = useState(false);
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const application = api.application.update.useMutation();
	const compose = api.compose.update.useMutation();
	const isBusy = isReading || application.isPending || compose.isPending;

	const save = async (icon: string | null) => {
		try {
			if (service.type === "compose") {
				await compose.mutateAsync({ composeId: service.id, icon });
				utils.compose.one.invalidate({ composeId: service.id });
			} else {
				await application.mutateAsync({ applicationId: service.id, icon });
				utils.application.one.invalidate({ applicationId: service.id });
			}
			utils.environment.one.invalidate();
			utils.overview.services.invalidate();
			toast.success(icon ? "Icon updated" : "Icon removed");
			setOpen(false);
		} catch {
			toast.error("Error updating the icon");
		}
	};

	const hasIcon = service.type === "application" || service.type === "compose";
	if (!hasIcon || !permissions?.service.create) {
		return <ServiceBadge service={service} />;
	}

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<button
					type="button"
					aria-label="Change icon"
					title="Change icon"
					className="group relative flex-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					<ServiceBadge service={service} />
					<span className="absolute -inset-1 flex items-center justify-center rounded-md bg-background/80 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
						<Pencil className="size-3.5" />
					</span>
				</button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Change icon</DialogTitle>
					<DialogDescription>
						Pick an icon or upload your own image.
					</DialogDescription>
				</DialogHeader>
				<Suspense
					fallback={
						<div className="flex h-64 items-center justify-center">
							<Loader2 className="size-4 animate-spin text-muted-foreground" />
						</div>
					}
				>
					<ServiceIconPicker
						disabled={isBusy}
						onReadingChange={setIsReading}
						onSelect={save}
					/>
				</Suspense>
				{service.icon && (
					<DialogFooter>
						<Button
							variant="secondary"
							disabled={isBusy}
							onClick={() => save(null)}
						>
							Remove icon
						</Button>
					</DialogFooter>
				)}
			</DialogContent>
		</Dialog>
	);
};
