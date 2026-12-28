import { Layers } from "lucide-react";
import { StackedCard } from "~/components/shared/stacked-card";
import type { RouterOutputs } from "~/utils/api";

interface ServiceTypesProps {
	projects: RouterOutputs["project"]["all"];
}

export const ServiceTypesCard = ({ projects }: ServiceTypesProps) => {
	const environments = projects.flatMap((project) => project.environments);
	const count = (
		...keys: (
			| "applications"
			| "compose"
			| "postgres"
			| "mysql"
			| "mariadb"
			| "mongo"
			| "redis"
			| "libsql"
		)[]
	) =>
		environments.reduce(
			(total, env) =>
				total + keys.reduce((sum, key) => sum + env[key].length, 0),
			0,
		);
	const types = [
		{ label: "Applications", value: count("applications") },
		{ label: "Compose", value: count("compose") },
		{
			label: "Databases",
			value: count("postgres", "mysql", "mariadb", "mongo", "redis", "libsql"),
		},
	];
	const total = types.reduce((sum, type) => sum + type.value, 0);

	return (
		<StackedCard title="Services by type" icon={Layers}>
			<div className="grid grid-cols-3 gap-4 sm:gap-8">
				{types.map((type) => (
					<div key={type.label} className="flex flex-col gap-2 text-sm">
						<span className="truncate text-xs text-muted-foreground">
							{type.label}
						</span>
						<span className="text-xl leading-7 font-semibold tracking-wide tabular-nums">
							{type.value}
						</span>
						<div
							aria-hidden
							className="h-1.5 overflow-hidden rounded-full bg-border"
						>
							<div
								className="h-full rounded-full bg-foreground"
								style={{ width: `${total ? (type.value / total) * 100 : 0}%` }}
							/>
						</div>
					</div>
				))}
			</div>
		</StackedCard>
	);
};
