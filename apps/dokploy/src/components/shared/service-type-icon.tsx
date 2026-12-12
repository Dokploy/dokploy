import type { ServiceType } from "@dokploy/server/db/schema";
import { CircuitBoard, GlobeIcon } from "lucide-react";
import { type ComponentType, type ReactNode, useState } from "react";
import {
	LibsqlIcon,
	MariadbIcon,
	MongodbIcon,
	MysqlIcon,
	PostgresqlIcon,
	RedisIcon,
} from "~/components/icons/data-tools-icons";
import { cn } from "~/lib/utils";

/** Every service type with its display label and icon, in the order filters list them. */
export const SERVICE_TYPE_OPTIONS: {
	value: ServiceType;
	label: string;
	icon: ComponentType<{ className?: string }>;
}[] = [
	{ value: "application", label: "Application", icon: GlobeIcon },
	{ value: "postgres", label: "PostgreSQL", icon: PostgresqlIcon },
	{ value: "mariadb", label: "MariaDB", icon: MariadbIcon },
	{ value: "mongo", label: "MongoDB", icon: MongodbIcon },
	{ value: "mysql", label: "MySQL", icon: MysqlIcon },
	{ value: "redis", label: "Redis", icon: RedisIcon },
	{ value: "compose", label: "Compose", icon: CircuitBoard },
	{ value: "libsql", label: "Libsql", icon: LibsqlIcon },
];

interface Props {
	type: ServiceType;
	icon?: string | null;
	autoIcon?: string | null;
	className?: string;
	imageClassName?: string;
}

const ServiceImage = ({
	src,
	className,
	children,
}: {
	src: string;
	className: string;
	children: ReactNode;
}) => {
	const [failed, setFailed] = useState(false);
	if (failed) return children;
	return (
		<img
			src={src}
			alt=""
			className={cn(className, "object-contain shrink-0")}
			onError={() => setFailed(true)}
		/>
	);
};

export const ServiceTypeIcon = ({
	type,
	icon,
	autoIcon,
	className = "size-4",
	imageClassName = className,
}: Props) => {
	const Icon =
		SERVICE_TYPE_OPTIONS.find((option) => option.value === type)?.icon ??
		GlobeIcon;
	const fallback = <Icon className={className} />;
	if (type !== "application" && type !== "compose") return fallback;

	const automatic =
		autoIcon && autoIcon !== icon ? (
			<ServiceImage key={autoIcon} src={autoIcon} className={imageClassName}>
				{fallback}
			</ServiceImage>
		) : (
			fallback
		);
	if (!icon) return automatic;
	return (
		<ServiceImage key={icon} src={icon} className={imageClassName}>
			{automatic}
		</ServiceImage>
	);
};
