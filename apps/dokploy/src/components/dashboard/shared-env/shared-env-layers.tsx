import {
	EyeIcon,
	EyeOffIcon,
	Layers,
	Lock,
	Pencil,
	Plus,
	X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Toggle } from "~/components/ui/toggle";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { SharedEnvDialog } from "./shared-env-dialog";

export type EnvView = "table" | "raw";
type ServiceType = "application" | "compose";
type Filter = "all" | "service" | "groups";
type Source =
	RouterOutputs["sharedEnv"]["forService"]["rows"][number]["source"];

const groupStyle =
	"border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-200";

export const useEnvView = (
	serviceId: string,
	serviceType: ServiceType,
	enabled = true,
) => {
	const { data } = api.sharedEnv.forService.useQuery(
		{ serviceId, serviceType },
		{ enabled: enabled && !!serviceId },
	);
	const [view, setView] = useState<EnvView | null>(null);
	const fallback: EnvView = data?.linked.length ? "table" : "raw";
	return [view ?? fallback, setView] as const;
};

interface Props {
	serviceId: string;
	serviceType: ServiceType;
	view: EnvView;
	onViewChange: (view: EnvView) => void;
}

export const SharedEnvLayers = ({
	serviceId,
	serviceType,
	view,
	onViewChange,
}: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canWrite = permissions?.envVars.write ?? false;
	const { data } = api.sharedEnv.forService.useQuery(
		{ serviceId, serviceType },
		{ enabled: !!serviceId },
	);
	const { mutateAsync, isPending } = api.sharedEnv.setLinks.useMutation();
	const [filter, setFilter] = useState<Filter>("all");
	const [showValues, setShowValues] = useState(false);
	const [dialog, setDialog] = useState<{ groupId?: string } | null>(null);

	if (!data || (!data.canReadGroups && data.available.length === 0)) {
		return null;
	}

	const linkedIds = data.linked.map((group) => group.sharedEnvId);
	const unlinked = data.available.filter(
		(group) => !linkedIds.includes(group.sharedEnvId),
	);
	const rows = data.rows.filter(
		(row) =>
			filter === "all" ||
			(filter === "service") === (row.source.type === "app"),
	);

	const saveLinks = async (sharedEnvIds: string[]) => {
		try {
			await mutateAsync({ serviceId, serviceType, sharedEnvIds });
			await utils.sharedEnv.invalidate();
			toast.success("Groups updated. Redeploy to apply.");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error updating groups",
			);
		}
	};

	const openGroup = (groupId: string) => {
		if (data.canReadGroups) setDialog({ groupId });
	};

	const showValue = (value: string | null) => {
		if (value === null) {
			return <Lock className="size-3.5" aria-label="No access" />;
		}
		return showValues ? value : "••••••••";
	};

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex flex-wrap items-center gap-2">
					{data.linked.map((group) => (
						<span
							key={group.sharedEnvId}
							className={cn(
								"inline-flex h-8 items-center gap-1 rounded-full border pr-1 pl-3 font-mono text-sm",
								groupStyle,
							)}
						>
							<button
								type="button"
								onClick={() => openGroup(group.sharedEnvId)}
								disabled={!data.canReadGroups}
							>
								{group.name}
							</button>
							{canWrite && (
								<button
									type="button"
									aria-label={`Unlink ${group.name}`}
									disabled={isPending}
									onClick={() =>
										saveLinks(
											linkedIds.filter((id) => id !== group.sharedEnvId),
										)
									}
									className="grid size-6 place-items-center rounded-full hover:bg-blue-500/20"
								>
									<X className="size-3.5" />
								</button>
							)}
						</span>
					))}
					{canWrite &&
						unlinked.map((group) => (
							<Button
								key={group.sharedEnvId}
								type="button"
								variant="outline"
								size="sm"
								disabled={isPending}
								onClick={() => saveLinks([...linkedIds, group.sharedEnvId])}
								className="h-8 rounded-full border-dashed font-mono text-muted-foreground"
							>
								<Plus className="size-3.5" />
								{group.name}
							</Button>
						))}
					{data.canReadGroups && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="h-8"
							onClick={() => setDialog({})}
						>
							<Layers className="size-4" />
							Manage groups
						</Button>
					)}
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{view === "table" && (
						<>
							<Toggle
								aria-label="Show values"
								pressed={showValues}
								onPressedChange={setShowValues}
							>
								{showValues ? (
									<EyeOffIcon className="size-4 text-muted-foreground" />
								) : (
									<EyeIcon className="size-4 text-muted-foreground" />
								)}
							</Toggle>
							<Tabs
								value={filter}
								onValueChange={(value) => setFilter(value as Filter)}
							>
								<TabsList>
									<TabsTrigger value="all">All</TabsTrigger>
									<TabsTrigger value="service">Service</TabsTrigger>
									<TabsTrigger value="groups">Groups</TabsTrigger>
								</TabsList>
							</Tabs>
						</>
					)}
					<Tabs
						value={view}
						onValueChange={(value) => onViewChange(value as EnvView)}
					>
						<TabsList>
							<TabsTrigger value="table">Table</TabsTrigger>
							<TabsTrigger value="raw">Raw</TabsTrigger>
						</TabsList>
					</Tabs>
				</div>
			</div>

			{view === "table" && (
				<div className="rounded-lg border">
					<Table className="table-fixed">
						<TableHeader>
							<TableRow>
								<TableHead className="w-[30%]">Key</TableHead>
								<TableHead>Value</TableHead>
								<TableHead className="w-40">Source</TableHead>
								<TableHead className="w-14">
									<span className="sr-only">Edit</span>
								</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{rows.length === 0 && (
								<TableRow>
									<TableCell
										colSpan={4}
										className="h-24 text-center text-muted-foreground"
									>
										No variables
									</TableCell>
								</TableRow>
							)}
							{rows.map((row) => (
								<TableRow key={row.key}>
									<TableCell className="align-top font-mono text-xs break-all whitespace-normal">
										{row.key}
									</TableCell>
									<TableCell className="align-top font-mono text-xs break-all whitespace-normal">
										<div className="flex flex-col gap-1">
											<span>{showValue(row.value)}</span>
											{row.overridden.map((entry) => (
												<span
													key={sourceKey(entry.source)}
													className="flex items-center gap-1 text-muted-foreground"
												>
													<s>{showValue(entry.value)}</s>·
													<span>{sourceName(entry.source)}</span>
												</span>
											))}
										</div>
									</TableCell>
									<TableCell className="align-top">
										<SourceBadge source={row.source} />
									</TableCell>
									<TableCell className="py-1 text-right align-top">
										{(row.source.type === "app" || data.canReadGroups) && (
											<Button
												type="button"
												variant="ghost"
												size="icon"
												aria-label={`Edit ${row.key}`}
												onClick={() =>
													row.source.type === "app"
														? onViewChange("raw")
														: openGroup(row.source.sharedEnvId)
												}
											>
												<Pencil className="size-4 text-muted-foreground" />
											</Button>
										)}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</div>
			)}

			<SharedEnvDialog
				environmentId={data.environmentId}
				groupId={dialog?.groupId}
				open={dialog !== null}
				onOpenChange={(open) => !open && setDialog(null)}
			/>
		</div>
	);
};

const sourceKey = (source: Source) =>
	source.type === "app" ? "app" : source.sharedEnvId;

const sourceName = (source: Source) =>
	source.type === "app" ? "service" : source.name;

const SourceBadge = ({ source }: { source: Source }) => (
	<span
		className={cn(
			"inline-flex h-6 max-w-full items-center truncate rounded-full border px-2 font-mono text-xs",
			source.type === "app"
				? "border-foreground bg-foreground text-background"
				: groupStyle,
		)}
	>
		{sourceName(source)}
	</span>
);
