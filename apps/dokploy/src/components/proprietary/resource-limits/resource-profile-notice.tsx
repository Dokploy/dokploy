import { skipToken } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";
import { formatCpu, formatMemory } from "./units";

export type ResourceLimitServiceType =
	| "application"
	| "compose"
	| "postgres"
	| "mysql"
	| "mariadb"
	| "mongo"
	| "redis"
	| "libsql";

export const useResourceProfile = (
	id: string,
	type: ResourceLimitServiceType | "kubernetes",
) =>
	api.resourceLimitProfile.forService.useQuery(
		type === "kubernetes" ? skipToken : { id, type },
		{ enabled: !!id },
	);

export const describeProfileLimits = (
	limits:
		| {
				memoryLimit?: string | null;
				cpuLimit?: string | null;
		  }
		| null
		| undefined,
) => {
	const parts = [
		limits?.memoryLimit && `memory ${formatMemory(limits.memoryLimit)}`,
		limits?.cpuLimit && `CPU ${formatCpu(limits.cpuLimit)}`,
	].filter(Boolean);
	return parts.length > 0 ? parts.join(", ") : "no limits for this type";
};

interface Props {
	id: string;
	type: Exclude<ResourceLimitServiceType, "compose">;
}

export const ResourceProfileNotice = ({ id, type }: Props) => {
	const utils = api.useUtils();
	const { data } = useResourceProfile(id, type);
	const { mutateAsync, isPending } =
		api.resourceLimitProfile.setOverride.useMutation();

	if (!data || (!data.profileName && !data.resourceLimitsOverride)) {
		return null;
	}

	const onToggle = async (enabled: boolean) => {
		await mutateAsync({ id, type, enabled })
			.then(async () => {
				toast.success(
					enabled ? "Server limits overridden" : "Server limits restored",
				);
				await utils.resourceLimitProfile.forService.invalidate({ id, type });
			})
			.catch((error) => toast.error(error.message));
	};

	return (
		<AlertBlock type="info">
			<div className="flex flex-col gap-3">
				{data.profileName && (
					<span>
						This server uses the resource profile{" "}
						<strong>{data.profileName}</strong>. Maximum:{" "}
						{describeProfileLimits(data.limits)}. Empty fields use the profile
						value.
					</span>
				)}
				{data.resourceLimitsOverride && !data.canOverride && (
					<span>
						Limits set by an administrator. Only users allowed to override
						resource limits can change them.
					</span>
				)}
				{data.canOverride && (
					<div className="flex items-center gap-2">
						<Switch
							id={`override-${id}`}
							checked={data.resourceLimitsOverride}
							disabled={isPending}
							onCheckedChange={onToggle}
						/>
						<Label htmlFor={`override-${id}`}>
							Override server limits for this service
						</Label>
					</div>
				)}
			</div>
		</AlertBlock>
	);
};
