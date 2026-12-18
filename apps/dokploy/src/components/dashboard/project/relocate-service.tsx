import { useNavigate } from "@tanstack/react-router";
import { ArrowRightLeft, Copy, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import type { CanvasService } from "./services";

interface Props {
	mode: "move" | "duplicate";
	service: CanvasService;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export const RelocateServiceDialog = ({
	mode,
	service,
	open,
	onOpenChange,
}: Props) => {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const [targetId, setTargetId] = useState("");
	const [pending, setPending] = useState(false);
	const { data: projects } = api.project.all.useQuery(undefined, {
		enabled: open,
	});
	const { runServiceAction } = useServiceActions();
	const duplicate = api.project.duplicate.useMutation();

	const targetProject = projects?.find((p) =>
		p.environments.some((e) => e.environmentId === targetId),
	);
	const isMove = mode === "move";

	const onSubmit = async () => {
		if (!targetProject) return;
		setPending(true);
		try {
			if (isMove) {
				await runServiceAction("move", service, {
					targetEnvironmentId: targetId,
				});
			} else {
				// With duplicateInSameProject, sourceEnvironmentId is where the copies are created.
				await duplicate.mutateAsync({
					sourceEnvironmentId: targetId,
					name: service.name,
					includeServices: true,
					selectedServices: [{ id: service.id, type: service.type }],
					duplicateInSameProject: true,
				});
			}
			toast.success(
				isMove ? `${service.name} moved` : `${service.name} duplicated`,
			);
			onOpenChange(false);
			await Promise.all([
				utils.environment.one.invalidate(),
				utils.environment.byProjectId.invalidate(),
				utils.project.all.invalidate(),
				utils.project.one.invalidate(),
			]);
			if (isMove || targetId !== service.environmentId) {
				await navigate({
					to: "/project/$projectId",
					params: { projectId: targetProject.projectId },
					search: {
						environmentId: targetId,
						service: isMove ? service.id : undefined,
					},
				});
			}
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setPending(false);
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				onOpenChange(next);
				if (!next) setTargetId("");
			}}
		>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>
						{isMove ? "Move" : "Duplicate"} {service.name}
					</DialogTitle>
					<DialogDescription>
						{isMove
							? "The service keeps its settings, containers and data. Only the environment it belongs to changes."
							: "Creates a copy with the same settings, domains and mounts. The copy is not deployed until you deploy it."}
					</DialogDescription>
				</DialogHeader>
				<div className="grid gap-2">
					<span className="app-label">Target environment</span>
					<Select value={targetId} onValueChange={setTargetId}>
						<SelectTrigger className="w-full">
							<SelectValue placeholder="Select an environment" />
						</SelectTrigger>
						<SelectContent>
							{projects?.flatMap((project) =>
								project.environments.map((env) => (
									<SelectItem
										key={env.environmentId}
										value={env.environmentId}
										disabled={
											isMove && env.environmentId === service.environmentId
										}
									>
										{project.name} / {env.name}
										{env.environmentId === service.environmentId && (
											<span className="text-muted-foreground/70">
												(current)
											</span>
										)}
									</SelectItem>
								)),
							)}
						</SelectContent>
					</Select>
				</div>
				<DialogFooter>
					<Button variant="secondary" onClick={() => onOpenChange(false)}>
						<X />
						Cancel
					</Button>
					<Button
						onClick={onSubmit}
						isLoading={pending}
						disabled={!targetProject}
					>
						{isMove ? <ArrowRightLeft /> : <Copy />}
						{isMove ? "Move service" : "Duplicate service"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
