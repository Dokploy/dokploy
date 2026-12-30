import { Gauge, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { EnterpriseFeatureGate } from "../enterprise-feature-gate";
import {
	HandleResourceProfile,
	SERVICE_TYPES,
} from "./handle-resource-profile";

const NO_PROFILE = "none";

const Subsection = ({
	title,
	description,
	children,
}: {
	title: string;
	description: string;
	children: ReactNode;
}) => (
	<div className="flex flex-col gap-3">
		<div>
			<p className="text-sm font-medium">{title}</p>
			<p className="text-xs text-muted-foreground">{description}</p>
		</div>
		{children}
	</div>
);

const ResourceProfiles = () => {
	const utils = api.useUtils();
	const { data: profiles, isPending } = api.resourceLimitProfile.all.useQuery();
	const { data: servers } = api.resourceLimitProfile.servers.useQuery();
	const {
		mutateAsync: remove,
		isPending: isRemoving,
		variables: removing,
	} = api.resourceLimitProfile.remove.useMutation();
	const serverNames = (resourceLimitProfileId: string) => [
		...(servers?.showLocalServer &&
		servers.localResourceLimitProfileId === resourceLimitProfileId
			? ["Dokploy server"]
			: []),
		...(servers?.servers ?? [])
			.filter((s) => s.resourceLimitProfileId === resourceLimitProfileId)
			.map((s) => s.name),
	];

	if (isPending) return <ListLoader rows={2} />;

	if (!profiles || profiles.length === 0) {
		return (
			<EmptyState
				icon={Gauge}
				title="No resource profiles yet"
				description="Create a profile with CPU and memory limits per service type, then assign it to your servers."
				action={<HandleResourceProfile />}
			/>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<ListToolbar count={profiles.length} noun="profile">
				<HandleResourceProfile />
			</ListToolbar>
			<RowList>
				{profiles.map((profile) => {
					const types = SERVICE_TYPES.filter(({ type }) =>
						Object.values(profile.limits[type] ?? {}).some(Boolean),
					).map(({ label }) => label);
					const assigned = serverNames(profile.resourceLimitProfileId);
					return (
						<Row
							key={profile.resourceLimitProfileId}
							title={
								<span className="truncate" title={profile.name}>
									{profile.name}
								</span>
							}
							meta={[
								types.length > 0 ? types.join(", ") : "No limits",
								`${profile.serverCount} ${profile.serverCount === 1 ? "server" : "servers"}`,
							].join(" · ")}
							actions={
								<>
									<HandleResourceProfile profile={profile} />
									<DialogAction
										title="Delete resource profile"
										description={`Delete "${profile.name}"? ${assigned.length > 0 ? `These servers will be left without a profile: ${assigned.join(", ")}. ` : ""}Running services keep their limits until their next deploy.`}
										type="destructive"
										onClick={async () => {
											await remove({
												resourceLimitProfileId: profile.resourceLimitProfileId,
											})
												.then(async () => {
													toast.success("Profile deleted");
													await Promise.all([
														utils.resourceLimitProfile.all.invalidate(),
														utils.resourceLimitProfile.servers.invalidate(),
													]);
												})
												.catch((error) => toast.error(error.message));
										}}
									>
										<Button
											variant="ghost"
											size="icon"
											aria-label="Delete profile"
											className="group hover:bg-red-500/10"
											isLoading={
												isRemoving &&
												removing?.resourceLimitProfileId ===
													profile.resourceLimitProfileId
											}
										>
											<Trash2 className="size-4 text-primary group-hover:text-red-500" />
										</Button>
									</DialogAction>
								</>
							}
						/>
					);
				})}
			</RowList>
		</div>
	);
};

const ResourceProfileServers = () => {
	const utils = api.useUtils();
	const { data: profiles } = api.resourceLimitProfile.all.useQuery();
	const { data, isPending } = api.resourceLimitProfile.servers.useQuery();
	const { mutateAsync: assign } = api.resourceLimitProfile.assign.useMutation();

	const rows = [
		...(data?.showLocalServer
			? [
					{
						serverId: null,
						name: "Dokploy server",
						ipAddress: "Local",
						resourceLimitProfileId: data.localResourceLimitProfileId,
					},
				]
			: []),
		...(data?.servers ?? []),
	];

	const onAssign = async (serverId: string | null, value: string) => {
		await assign({
			serverId,
			resourceLimitProfileId: value === NO_PROFILE ? null : value,
		})
			.then(async () => {
				toast.success("Resource profile assigned");
				await Promise.all([
					utils.resourceLimitProfile.servers.invalidate(),
					utils.resourceLimitProfile.all.invalidate(),
					utils.resourceLimitProfile.forService.invalidate(),
				]);
			})
			.catch((error) => toast.error(error.message));
	};

	if (isPending) return <ListLoader rows={2} />;

	if (rows.length === 0) {
		return <p className="text-sm text-muted-foreground">No servers yet.</p>;
	}

	return (
		<RowList>
			{rows.map((row) => (
				<Row
					key={row.serverId ?? "local"}
					title={
						<span className="truncate" title={row.name}>
							{row.name}
						</span>
					}
					meta={row.ipAddress}
					nowrap
					status={
						<Select
							value={row.resourceLimitProfileId ?? NO_PROFILE}
							onValueChange={(value) => onAssign(row.serverId, value)}
						>
							<SelectTrigger
								className="w-40 sm:w-56"
								aria-label={`Resource profile of ${row.name}`}
							>
								<span className="truncate">
									<SelectValue />
								</span>
							</SelectTrigger>
							<SelectContent align="end" className="max-w-72">
								<SelectItem value={NO_PROFILE}>No profile</SelectItem>
								{profiles?.map((profile) => (
									<SelectItem
										key={profile.resourceLimitProfileId}
										value={profile.resourceLimitProfileId}
										className="*:[span]:last:min-w-0"
									>
										<span className="truncate" title={profile.name}>
											{profile.name}
										</span>
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					}
				/>
			))}
		</RowList>
	);
};

export function ResourceLimitsSection() {
	return (
		<EnterpriseFeatureGate
			lockedProps={{
				title: "Resource limits",
				description:
					"Enforcing CPU and memory limits per server is part of Dokploy Enterprise.",
			}}
		>
			<div className="flex flex-col gap-10">
				<Subsection
					title="Profiles"
					description="Each profile sets the default and maximum CPU and memory for every service type."
				>
					<ResourceProfiles />
				</Subsection>
				<Subsection
					title="Servers"
					description="The profile each server uses. Changes apply on the next deploy of each service."
				>
					<ResourceProfileServers />
				</Subsection>
			</div>
		</EnterpriseFeatureGate>
	);
}
