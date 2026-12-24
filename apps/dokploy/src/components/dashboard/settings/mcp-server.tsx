import { PlugZap } from "lucide-react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

export const McpServer = () => {
	const { data, refetch } = api.mcp.settings.useQuery();
	const { mutateAsync, isPending } = api.mcp.updateSettings.useMutation();

	if (!data) return null;

	const onToggle = async (enabled: boolean) => {
		try {
			await mutateAsync({ enabled });
			await refetch();
			toast.success(enabled ? "MCP enabled" : "MCP disabled");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error saving the MCP setting",
			);
		}
	};

	return (
		<Card className="mx-auto w-full max-w-5xl rounded-xl bg-sidebar p-1.5 sm:p-2.5">
			<div className="rounded-xl bg-background shadow-md">
				<CardHeader>
					<CardTitle className="flex flex-row gap-2 text-xl">
						<PlugZap className="size-6 self-center text-muted-foreground" />
						MCP
					</CardTitle>
					<CardDescription>
						Let AI clients like Claude or Cursor manage your services. Each user
						signs in and chooses what to connect.
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-4 border-t px-3 py-6 sm:px-6">
					{!data.url && (
						<AlertBlock type="warning">
							Set a domain with HTTPS for Dokploy above before enabling this.
						</AlertBlock>
					)}
					<div className="flex items-center gap-3">
						<Switch
							id="mcp-enabled"
							checked={data.enabled}
							onCheckedChange={onToggle}
							disabled={isPending || (!data.url && !data.enabled)}
						/>
						<Label htmlFor="mcp-enabled">Enable MCP</Label>
					</div>
					{data.enabled && data.url && (
						<div className="flex flex-col gap-2">
							<Label htmlFor="mcp-url">URL for your AI client</Label>
							<Input id="mcp-url" value={data.url} readOnly enableCopyButton />
							<p className="text-xs text-muted-foreground">
								Turning this off blocks every connected app.
							</p>
						</div>
					)}
				</CardContent>
			</div>
		</Card>
	);
};
