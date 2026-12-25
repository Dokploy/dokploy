import { useNavigate } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import { CheckIcon, CopyIcon, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { ServiceChips } from "./service-chips";
import type { CanvasService } from "./services";

interface Props {
	services: CanvasService[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export const DeleteServiceDialog = ({
	services,
	open,
	onOpenChange,
}: Props) => {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const [confirmName, setConfirmName] = useState("");
	const [deleteVolumes, setDeleteVolumes] = useState(false);
	const [copied, setCopied] = useState(false);
	const [pending, setPending] = useState(false);
	const { runServiceAction } = useServiceActions();
	const single = services.length === 1;
	const label = single
		? (services[0]?.name ?? "")
		: `${services.length} services`;
	const confirmText = single ? label : `delete ${label}`;
	const deploying = services.filter((s) => s.status === "running");

	useEffect(() => {
		if (!copied) return;
		const timeout = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timeout);
	}, [copied]);

	const onDelete = async () => {
		setPending(true);
		let deleted = 0;
		for (const service of services) {
			try {
				await runServiceAction("delete", service, { deleteVolumes });
				deleted++;
			} catch (error) {
				toast.error(`${service.name}: ${(error as Error).message}`);
			}
		}
		setPending(false);
		if (deleted === 0) return;
		toast.success(single ? `${label} deleted` : `${deleted} services deleted`);
		onOpenChange(false);
		if (single) {
			await navigate({
				to: ".",
				search: (prev) => ({
					...prev,
					service: undefined,
					tab: undefined,
					deployment: undefined,
					backup: undefined,
				}),
			});
		}
		await utils.environment.one.invalidate();
		await utils.project.all.invalidate();
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				onOpenChange(next);
				if (!next) {
					setConfirmName("");
					setDeleteVolumes(false);
				}
			}}
		>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Delete {label}?</DialogTitle>
					<DialogDescription>
						{single
							? "This removes the service, its deployments and its containers. It can't be undone."
							: "This removes the services, their deployments and their containers. It can't be undone."}
					</DialogDescription>
				</DialogHeader>
				<form
					id="delete-service"
					className="grid gap-3"
					onSubmit={(e) => {
						e.preventDefault();
						if (confirmName === confirmText) onDelete();
					}}
				>
					{!single && <ServiceChips services={services} />}
					{!single && deploying.length > 0 && (
						<p className="text-sm text-yellow-600 dark:text-yellow-500">
							Still deploying: {deploying.map((s) => s.name).join(", ")}
						</p>
					)}
					<div className="grid gap-2 text-sm">
						<label
							htmlFor="delete-service-name"
							className="text-muted-foreground"
						>
							Type{" "}
							<span className="font-medium text-foreground">{confirmText}</span>
							<button
								type="button"
								onClick={() => {
									copy(confirmText);
									setCopied(true);
								}}
								className="mx-1 inline-flex size-5 translate-y-0.5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
								aria-label="Copy confirmation text"
								title="Copy"
							>
								{copied ? (
									<CheckIcon className="size-3.5 text-emerald-500" />
								) : (
									<CopyIcon className="size-3.5" />
								)}
							</button>
							to confirm
						</label>
						<Input
							id="delete-service-name"
							autoFocus
							value={confirmName}
							onChange={(e) => setConfirmName(e.target.value)}
							placeholder={confirmText}
						/>
					</div>
					{services.some((s) => s.type === "compose") && (
						<label
							htmlFor="delete-service-volumes"
							className="flex items-center gap-2 text-sm text-muted-foreground"
						>
							<Checkbox
								id="delete-service-volumes"
								checked={deleteVolumes}
								onCheckedChange={(checked) =>
									setDeleteVolumes(checked === true)
								}
							/>
							{single
								? "Also delete its volumes"
								: "Also delete the volumes of the compose services"}
						</label>
					)}
				</form>
				<DialogFooter>
					<Button variant="secondary" onClick={() => onOpenChange(false)}>
						Cancel
					</Button>
					<Button
						type="submit"
						form="delete-service"
						variant="destructive"
						isLoading={pending}
						disabled={confirmName !== confirmText}
					>
						<Trash2 />
						{single ? "Delete service" : `Delete ${label}`}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
