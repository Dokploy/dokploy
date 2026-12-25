import { useNavigate } from "@tanstack/react-router";
import { ArrowRightLeft, Copy } from "lucide-react";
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
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { ServiceChips } from "./service-chips";
import type { CanvasService } from "./services";

const NEW_PROJECT = "new-project";

interface Props {
	mode: "move" | "duplicate";
	services: CanvasService[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export const RelocateServiceDialog = ({
	mode,
	services,
	open,
	onOpenChange,
}: Props) => {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const [targetId, setTargetId] = useState("");
	const [projectName, setProjectName] = useState("");
	const [pending, setPending] = useState(false);
	const { data: projects } = api.project.all.useQuery(undefined, {
		enabled: open,
	});
	const { runServiceAction } = useServiceActions();
	const duplicate = api.project.duplicate.useMutation();

	const isMove = mode === "move";
	const single = services.length === 1;
	const label = single ? services[0]?.name : `${services.length} services`;
	const sourceId = services[0]?.environmentId;
	const toNewProject = targetId === NEW_PROJECT;
	const targetProject = projects?.find((p) =>
		p.environments.some((e) => e.environmentId === targetId),
	);

	const onSubmit = async () => {
		setPending(true);
		try {
			let projectId = targetProject?.projectId;
			let environmentId = targetId;
			let failed = 0;
			if (isMove) {
				for (const service of services) {
					try {
						await runServiceAction("move", service, {
							targetEnvironmentId: targetId,
						});
					} catch (error) {
						failed++;
						toast.error(`${service.name}: ${(error as Error).message}`);
					}
				}
			} else {
				// With duplicateInSameProject, sourceEnvironmentId is where the copies are created.
				const created = await duplicate.mutateAsync({
					sourceEnvironmentId: toNewProject ? (sourceId ?? "") : targetId,
					name: toNewProject ? projectName.trim() : (label ?? ""),
					includeServices: true,
					selectedServices: services.map(({ id, type }) => ({ id, type })),
					duplicateInSameProject: !toNewProject,
				});
				if (toNewProject && created) {
					projectId = created.projectId;
					environmentId = created.environmentId;
				}
			}
			await Promise.all([
				utils.environment.one.invalidate(),
				utils.environment.byProjectId.invalidate(),
				utils.project.all.invalidate(),
				utils.project.one.invalidate(),
			]);
			if (failed === services.length) return;
			toast.success(
				`${failed > 0 ? `${services.length - failed} services` : label} ${isMove ? "moved" : "duplicated"}`,
			);
			onOpenChange(false);
			if (projectId && failed === 0 && environmentId !== sourceId) {
				await navigate({
					to: "/project/$projectId",
					params: { projectId },
					search: {
						environmentId,
						service: isMove && single ? services[0]?.id : undefined,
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
				if (!next) {
					setTargetId("");
					setProjectName("");
				}
			}}
		>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>
						{isMove ? "Move" : "Duplicate"} {label}
					</DialogTitle>
					<DialogDescription>
						{isMove
							? "Settings, containers and data are kept. Only the environment changes."
							: "Copies the settings, domains and mounts. Copies are not deployed until you deploy them."}
					</DialogDescription>
				</DialogHeader>
				{!single && <ServiceChips services={services} />}
				<div className="grid gap-2">
					<span className="app-label">Target environment</span>
					<Select value={targetId} onValueChange={setTargetId}>
						<SelectTrigger className="w-full">
							<SelectValue placeholder="Select an environment" />
						</SelectTrigger>
						<SelectContent>
							{!isMove && (
								<SelectItem value={NEW_PROJECT}>New project…</SelectItem>
							)}
							{projects?.flatMap((project) =>
								project.environments.map((env) => (
									<SelectItem
										key={env.environmentId}
										value={env.environmentId}
										disabled={isMove && env.environmentId === sourceId}
									>
										{project.name} / {env.name}
										{env.environmentId === sourceId && (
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
				{toNewProject && (
					<div className="grid gap-2">
						<Label htmlFor="new-project-name">Project name</Label>
						<Input
							id="new-project-name"
							autoFocus
							value={projectName}
							onChange={(e) => setProjectName(e.target.value)}
						/>
					</div>
				)}
				<DialogFooter>
					<Button variant="secondary" onClick={() => onOpenChange(false)}>
						Cancel
					</Button>
					<Button
						onClick={onSubmit}
						isLoading={pending}
						disabled={toNewProject ? !projectName.trim() : !targetProject}
					>
						{isMove ? <ArrowRightLeft /> : <Copy />}
						{isMove ? "Move" : "Duplicate"} {single ? "service" : "services"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
