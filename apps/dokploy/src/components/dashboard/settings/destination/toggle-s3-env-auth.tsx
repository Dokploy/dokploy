import { HelpCircle } from "lucide-react";
import { toast } from "sonner";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { api } from "~/utils/api";

export const ToggleS3EnvAuth = () => {
	const { data: user } = api.user.get.useQuery();
	const { data, refetch } = api.settings.getWebServerSettings.useQuery(
		undefined,
		{ enabled: !!user?.isInstanceOwner },
	);
	const { mutateAsync, isPending } = api.settings.updateS3EnvAuth.useMutation();

	if (!user?.isInstanceOwner || user.role !== "owner" || !data) {
		return null;
	}

	const enabledOrganizationId = data.s3EnvAuthOrganizationId;
	const enabledHere = enabledOrganizationId === user.organizationId;
	const enabledElsewhere = !!enabledOrganizationId && !enabledHere;

	const handleToggle = async (checked: boolean) => {
		try {
			await mutateAsync({ enabled: checked });
			await refetch();
			toast.success("IAM role setting updated");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error updating setting",
			);
		}
	};

	return (
		<div className="flex flex-col gap-1">
			<div className="flex items-center gap-4">
				<Switch
					checked={enabledHere}
					disabled={isPending}
					onCheckedChange={handleToggle}
				/>
				<TooltipProvider delayDuration={0}>
					<Tooltip>
						<TooltipTrigger asChild>
							<Label className="text-primary flex items-center gap-1.5 cursor-pointer">
								Use this server's IAM role
								<HelpCircle className="size-4 text-muted-foreground" />
							</Label>
						</TooltipTrigger>
						<TooltipContent side="top" className="max-w-sm">
							<p>
								Lets destinations of this organization without access keys
								authenticate with the IAM role or environment credentials of the
								Dokploy server. Scope the role to your backup buckets only. On
								AWS EC2, set the IMDSv2 hop limit to 2 or more so the Dokploy
								container can reach the role.
							</p>
						</TooltipContent>
					</Tooltip>
				</TooltipProvider>
			</div>
			{enabledElsewhere && (
				<span className="text-xs text-muted-foreground">
					Currently enabled for another organization. Turning it on here moves
					it to this organization.
				</span>
			)}
		</div>
	);
};
