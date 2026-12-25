import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { MB, NANO_CPU, UnitInput } from "~/components/ui/unit-input";
import { api } from "~/utils/api";
import {
	describeProfileLimits,
	useResourceProfile,
} from "./resource-profile-notice";

interface Props {
	composeId: string;
}

export const ComposeResourceLimits = ({ composeId }: Props) => {
	const utils = api.useUtils();
	const { data } = useResourceProfile(composeId, "compose");
	const { mutateAsync, isPending } =
		api.resourceLimitProfile.setOverride.useMutation();
	const [enabled, setEnabled] = useState(false);
	const [memoryLimit, setMemoryLimit] = useState("");
	const [cpuLimit, setCpuLimit] = useState("");

	const savedEnabled = data?.resourceLimitsOverride;
	const savedMemory = data?.overrideMemoryLimit;
	const savedCpu = data?.overrideCpuLimit;
	useEffect(() => {
		if (savedEnabled === undefined) return;
		setEnabled(savedEnabled);
		setMemoryLimit(savedMemory ?? "");
		setCpuLimit(savedCpu ?? "");
	}, [savedEnabled, savedMemory, savedCpu]);

	if (!data || (!data.profileName && !data.resourceLimitsOverride)) {
		return null;
	}

	const onSave = async () => {
		await mutateAsync({
			id: composeId,
			type: "compose",
			enabled,
			memoryLimit: memoryLimit || null,
			cpuLimit: cpuLimit || null,
		})
			.then(async () => {
				toast.success("Resource limits updated");
				await utils.resourceLimitProfile.forService.invalidate({
					id: composeId,
					type: "compose",
				});
			})
			.catch((error) => toast.error(error.message));
	};

	return (
		<Card className="bg-background">
			<CardHeader>
				<CardTitle>Resource Limits</CardTitle>
				<CardDescription>
					Limits are applied to every container of this compose after each
					deploy.
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
				{data.profileName && (
					<AlertBlock type="info">
						This server uses the resource profile{" "}
						<strong>{data.profileName}</strong>. Maximum per container:{" "}
						{describeProfileLimits(data.limits)}.
					</AlertBlock>
				)}
				{data.resourceLimitsOverride && !data.canOverride && (
					<AlertBlock type="info">
						An administrator set the limits of this compose. Maximum per
						container:{" "}
						{describeProfileLimits({
							memoryLimit: data.overrideMemoryLimit,
							cpuLimit: data.overrideCpuLimit,
						})}
						.
					</AlertBlock>
				)}
				{data.canOverride && (
					<>
						<div className="flex items-center gap-2">
							<Switch
								id="compose-limits-override"
								checked={enabled}
								onCheckedChange={setEnabled}
							/>
							<Label htmlFor="compose-limits-override">
								Override server limits for this compose
							</Label>
						</div>
						{enabled && (
							<div className="grid w-full md:grid-cols-2 gap-4">
								<div className="flex flex-col gap-2">
									<Label>Memory limit per container</Label>
									<UnitInput
										value={memoryLimit}
										onChange={setMemoryLimit}
										unit="MB"
										factor={MB}
										step={256}
										placeholder="No limit"
									/>
								</div>
								<div className="flex flex-col gap-2">
									<Label>CPU limit per container</Label>
									<UnitInput
										value={cpuLimit}
										onChange={setCpuLimit}
										unit="CPU"
										factor={NANO_CPU}
										step={0.25}
										placeholder="No limit"
									/>
								</div>
							</div>
						)}
						<div className="flex justify-end">
							<Button isLoading={isPending} onClick={onSave}>
								Save
							</Button>
						</div>
					</>
				)}
			</CardContent>
		</Card>
	);
};
