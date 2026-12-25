import type { ApiKeyResources } from "@dokploy/server/lib/api-key-access";
import { Checkbox } from "~/components/ui/checkbox";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

type Environment =
	RouterOutputs["project"]["all"][number]["environments"][number];

type ResourceNode = {
	id: string;
	name: string;
	key: keyof ApiKeyResources;
	children: ResourceNode[];
};

const toServiceNodes = (environment: Environment): ResourceNode[] =>
	[
		...environment.applications.map((s) => [s.applicationId, s.name]),
		...environment.compose.map((s) => [s.composeId, s.name]),
		...environment.postgres.map((s) => [s.postgresId, s.name]),
		...environment.mysql.map((s) => [s.mysqlId, s.name]),
		...environment.mariadb.map((s) => [s.mariadbId, s.name]),
		...environment.mongo.map((s) => [s.mongoId, s.name]),
		...environment.redis.map((s) => [s.redisId, s.name]),
		...environment.libsql.map((s) => [s.libsqlId, s.name]),
		...environment.kubernetes.map((s) => [s.kubernetesId, s.name]),
	].map(([id = "", name = ""]) => ({
		id,
		name,
		key: "accessedServices",
		children: [],
	}));

const toResourceTree = (
	projects: RouterOutputs["project"]["all"],
): ResourceNode[] =>
	projects.map((project) => ({
		id: project.projectId,
		name: project.name,
		key: "accessedProjects",
		children: project.environments.map((environment) => ({
			id: environment.environmentId,
			name: environment.name,
			key: "accessedEnvironments",
			children: toServiceNodes(environment),
		})),
	}));

const withDescendants = (node: ResourceNode): ResourceNode[] => [
	node,
	...node.children.flatMap(withDescendants),
];

const setSelected = (
	value: ApiKeyResources,
	nodes: ResourceNode[],
	selected: boolean,
) => {
	const next = { ...value };
	for (const { key, id } of nodes) {
		const others = next[key].filter((current) => current !== id);
		next[key] = selected ? [...others, id] : others;
	}
	return next;
};

interface Props {
	value: ApiKeyResources;
	onChange: (value: ApiKeyResources) => void;
}

export const ApiKeyResourcePicker = ({ value, onChange }: Props) => {
	const { data: projects = [], isPending } = api.project.all.useQuery();

	const renderNode = (node: ResourceNode, ancestors: ResourceNode[] = []) => {
		const nodes = withDescendants(node);
		const isSelected = ({ key, id }: ResourceNode) => value[key].includes(id);
		const allSelected = nodes.every(isSelected);

		return (
			<div key={node.id} className="flex flex-col">
				<label
					htmlFor={`resource-${node.id}`}
					className="flex cursor-pointer items-center gap-2.5 py-1.5 text-sm"
				>
					<Checkbox
						id={`resource-${node.id}`}
						checked={allSelected || (nodes.some(isSelected) && "indeterminate")}
						onCheckedChange={(checked) =>
							onChange(
								setSelected(
									value,
									checked ? [...ancestors, ...nodes] : nodes,
									!!checked,
								),
							)
						}
					/>
					<span
						className={cn(
							"truncate",
							ancestors.length === 0 ? "font-medium" : "text-muted-foreground",
						)}
					>
						{node.name}
					</span>
				</label>
				{node.children.length > 0 && (
					<div className="ml-2 border-l pl-4">
						{node.children.map((child) =>
							renderNode(child, [...ancestors, node]),
						)}
					</div>
				)}
			</div>
		);
	};

	if (!isPending && projects.length === 0) {
		return <p className="text-sm text-muted-foreground">No projects found</p>;
	}

	return (
		<div className="max-h-60 divide-y overflow-y-auto rounded-lg border px-4 *:py-1">
			{toResourceTree(projects).map((project) => renderNode(project))}
		</div>
	);
};
