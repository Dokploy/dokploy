import { PenBoxIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { MB, NANO_CPU, UnitInput } from "~/components/ui/unit-input";
import { api } from "~/utils/api";
import type { ResourceLimitServiceType } from "./resource-profile-notice";

type Field =
	| "memoryLimit"
	| "memoryReservation"
	| "cpuLimit"
	| "cpuReservation";
type Limits = Partial<
	Record<ResourceLimitServiceType, Partial<Record<Field, string | null>>>
>;

export const SERVICE_TYPES: {
	type: ResourceLimitServiceType;
	label: string;
}[] = [
	{ type: "application", label: "Application" },
	{ type: "compose", label: "Compose" },
	{ type: "postgres", label: "PostgreSQL" },
	{ type: "mysql", label: "MySQL" },
	{ type: "mariadb", label: "MariaDB" },
	{ type: "mongo", label: "MongoDB" },
	{ type: "redis", label: "Redis" },
	{ type: "libsql", label: "libSQL" },
];

const FIELDS: { field: Field; label: string; memory: boolean }[] = [
	{ field: "memoryLimit", label: "Memory limit", memory: true },
	{ field: "memoryReservation", label: "Memory reservation", memory: true },
	{ field: "cpuLimit", label: "CPU limit", memory: false },
	{ field: "cpuReservation", label: "CPU reservation", memory: false },
];

interface Props {
	profile?: { resourceLimitProfileId: string; name: string; limits: Limits };
}

export const HandleResourceProfile = ({ profile }: Props) => {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [limits, setLimits] = useState<Limits>({});
	const create = api.resourceLimitProfile.create.useMutation();
	const update = api.resourceLimitProfile.update.useMutation();
	const mutation = profile ? update : create;

	const onOpenChange = (next: boolean) => {
		if (next) {
			setName(profile?.name ?? "");
			setLimits(profile?.limits ?? {});
			mutation.reset();
		}
		setOpen(next);
	};

	const setValue = (
		type: ResourceLimitServiceType,
		field: Field,
		value: string,
	) =>
		setLimits((current) => ({
			...current,
			[type]: { ...current[type], [field]: value || null },
		}));

	const onSubmit = async () => {
		const payload = { name, limits };
		const request = profile
			? update.mutateAsync({
					...payload,
					resourceLimitProfileId: profile.resourceLimitProfileId,
				})
			: create.mutateAsync(payload);
		await request
			.then(async () => {
				toast.success(profile ? "Profile updated" : "Profile created");
				await Promise.all([
					utils.resourceLimitProfile.all.invalidate(),
					utils.resourceLimitProfile.forService.invalidate(),
				]);
				setOpen(false);
			})
			.catch(() => undefined);
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogTrigger asChild>
				{profile ? (
					<Button variant="ghost" size="icon" aria-label="Edit profile">
						<PenBoxIcon className="size-4 text-muted-foreground" />
					</Button>
				) : (
					<Button>
						<PlusIcon className="size-4" />
						Create profile
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>
						{profile ? "Edit resource profile" : "Create resource profile"}
					</DialogTitle>
					<DialogDescription>
						Values are defaults and maximums for every service of that type on
						the servers using this profile. Leave a field empty for no limit.
					</DialogDescription>
				</DialogHeader>
				{mutation.isError && (
					<AlertBlock type="error">{mutation.error?.message}</AlertBlock>
				)}
				<div className="flex flex-col gap-2">
					<Label htmlFor="resource-profile-name">Name</Label>
					<Input
						id="resource-profile-name"
						placeholder="Resources XL"
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				</div>
				<div className="flex flex-col gap-4">
					{SERVICE_TYPES.map(({ type, label }) => (
						<div
							key={type}
							className="rounded-lg border p-4 flex flex-col gap-3"
						>
							<div className="flex flex-col">
								<span className="font-medium">{label}</span>
								{type === "compose" && (
									<span className="text-xs text-muted-foreground">
										Applied to each container. CPU reservation only applies to
										stack composes.
									</span>
								)}
							</div>
							<div className="grid gap-4 md:grid-cols-4">
								{FIELDS.map(({ field, label: fieldLabel, memory }) => (
									<div key={field} className="flex flex-col gap-1.5">
										<Label className="text-xs">{fieldLabel}</Label>
										<UnitInput
											value={limits[type]?.[field] ?? ""}
											onChange={(value) => setValue(type, field, value)}
											unit={memory ? "MB" : "CPU"}
											factor={memory ? MB : NANO_CPU}
											step={memory ? 256 : 0.25}
											placeholder="No limit"
										/>
									</div>
								))}
							</div>
						</div>
					))}
				</div>
				<DialogFooter>
					<Button
						isLoading={mutation.isPending}
						disabled={!name.trim()}
						onClick={onSubmit}
					>
						{profile ? "Save" : "Create"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
