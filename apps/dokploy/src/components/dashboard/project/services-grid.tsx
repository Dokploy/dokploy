import { Loader2, Search } from "lucide-react";
import { useState } from "react";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { CreateServiceMenu } from "./create-service-menu";
import { EmptyCanvas } from "./empty-canvas";
import { ServiceNode } from "./service-node";
import type { CanvasService } from "./services";
import { useNodeActions } from "./use-node-actions";

interface Props {
	services: CanvasService[];
	environmentId: string;
	projectName?: string;
	loading?: boolean;
	onOpen: (serviceId: string, tab?: string) => void;
}

export const ServicesGrid = ({
	services,
	environmentId,
	projectName,
	loading,
	onOpen,
}: Props) => {
	const { canDeploy, act, dialog } = useNodeActions(environmentId);
	const [query, setQuery] = useState("");
	const [type, setType] = useState("all");

	if (loading) {
		return (
			<div className="flex flex-1 items-center justify-center">
				<Loader2 className="size-4 animate-spin text-muted-foreground/70" />
			</div>
		);
	}
	if (services.length === 0) {
		return (
			<div className="relative flex-1">
				<EmptyCanvas environmentId={environmentId} projectName={projectName} />
			</div>
		);
	}

	const q = query.trim().toLowerCase();
	const types = SERVICE_TYPE_OPTIONS.filter((option) =>
		services.some((s) => s.type === option.value),
	);
	const visible = services.filter(
		(s) =>
			(type === "all" || s.type === type) &&
			(!q ||
				s.name.toLowerCase().includes(q) ||
				s.domain?.toLowerCase().includes(q)),
	);

	return (
		<div className="app-page-x min-h-0 flex-1 overflow-y-auto pt-6 pb-10">
			<div className="flex flex-wrap items-center gap-2.5 pb-5">
				<label className="app-field flex h-9 w-full max-w-xs items-center gap-2.5 border px-3">
					<Search className="size-3.5 flex-none text-muted-foreground/70" />
					<input
						type="search"
						aria-label="Filter services"
						placeholder="Filter services…"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70"
					/>
				</label>
				<Select value={type} onValueChange={setType}>
					<SelectTrigger
						aria-label="Service type"
						className="w-40 data-[size=default]:h-9"
					>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="all">All types</SelectItem>
						{types.map((option) => (
							<SelectItem key={option.value} value={option.value}>
								{option.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<span className="flex-1" />
				<CreateServiceMenu
					environmentId={environmentId}
					projectName={projectName}
				/>
			</div>
			{visible.length === 0 ? (
				<p className="py-16 text-center text-sm text-muted-foreground">
					No services match.
				</p>
			) : (
				<div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4">
					{visible.map((service) => (
						<ServiceNode
							key={service.id}
							service={service}
							canDeploy={canDeploy}
							className="w-full"
							onOpen={(tab) => onOpen(service.id, tab)}
							onAction={(action) => act(service, action)}
						/>
					))}
				</div>
			)}
			{dialog}
		</div>
	);
};
