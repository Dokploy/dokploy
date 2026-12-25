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
import { ServiceDependents } from "./service-dependents";
import type { CanvasService } from "./services";

interface Props {
	service: CanvasService;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export const DeleteServiceDialog = ({ service, open, onOpenChange }: Props) => {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const [confirmName, setConfirmName] = useState("");
	const [deleteVolumes, setDeleteVolumes] = useState(false);
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return;
		const timeout = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timeout);
	}, [copied]);

	const mutations = {
		application: api.application.delete.useMutation(),
		compose: api.compose.delete.useMutation(),
		postgres: api.postgres.remove.useMutation(),
		mysql: api.mysql.remove.useMutation(),
		mariadb: api.mariadb.remove.useMutation(),
		mongo: api.mongo.remove.useMutation(),
		redis: api.redis.remove.useMutation(),
		libsql: api.libsql.remove.useMutation(),
	};
	const mutation = mutations[service.type];

	const onDelete = async () => {
		const idKey =
			service.type === "application" ? "applicationId" : `${service.type}Id`;
		await mutation
			.mutateAsync({ [idKey]: service.id, deleteVolumes } as never)
			.then(async () => {
				toast.success(`${service.name} deleted`);
				onOpenChange(false);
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
				await utils.environment.one.invalidate();
				await utils.project.all.invalidate();
			})
			.catch((error: Error) => toast.error(error.message));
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
					<DialogTitle>Delete {service.name}?</DialogTitle>
					<DialogDescription>
						This removes the service, its deployments and its containers. It
						can't be undone.
					</DialogDescription>
				</DialogHeader>
				<ServiceDependents service={service} />
				<form
					id="delete-service"
					className="grid gap-3"
					onSubmit={(e) => {
						e.preventDefault();
						if (confirmName === service.name) onDelete();
					}}
				>
					<div className="grid gap-2 text-sm">
						<label
							htmlFor="delete-service-name"
							className="text-muted-foreground"
						>
							Type{" "}
							<span className="font-medium text-foreground">
								{service.name}
							</span>
							<button
								type="button"
								onClick={() => {
									copy(service.name);
									setCopied(true);
								}}
								className="mx-1 inline-flex size-5 translate-y-0.5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
								aria-label="Copy name"
								title="Copy name"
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
							placeholder={service.name}
						/>
					</div>
					{service.type === "compose" && (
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
							Also delete its volumes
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
						isLoading={mutation.isPending}
						disabled={confirmName !== service.name}
					>
						<Trash2 />
						Delete service
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
