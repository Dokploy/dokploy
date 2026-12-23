import { PlugZap } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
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
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { api } from "~/utils/api";

export const McpServer = () => {
	const { data, refetch } = api.mcp.settings.useQuery();
	const { mutateAsync, isPending } = api.mcp.updateSettings.useMutation();
	const [url, setUrl] = useState("");

	useEffect(() => {
		setUrl(data?.resourceUrl ?? "");
	}, [data?.resourceUrl]);

	if (!data) return null;

	const canEdit = !data.isManagedByEnv;

	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		const resourceUrl = url.trim() || null;
		try {
			await mutateAsync({ resourceUrl });
			await refetch();
			toast.success(
				resourceUrl ? "MCP sign-in enabled" : "MCP sign-in disabled",
			);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error saving the MCP URL",
			);
		}
	};

	return (
		<Card className="mx-auto w-full max-w-5xl rounded-xl bg-sidebar p-1.5 sm:p-2.5">
			<div className="rounded-xl bg-background shadow-md">
				<CardHeader>
					<CardTitle className="flex flex-row gap-2 text-xl">
						<PlugZap className="size-6 self-center text-muted-foreground" />
						MCP sign-in
					</CardTitle>
					<CardDescription>
						Let AI clients connect to your Dokploy MCP server by signing in,
						without copying an API key.
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-4 border-t px-3 py-6 sm:px-6">
					{!data.isDokployUrlSecure && (
						<AlertBlock type="warning">
							Set a domain with HTTPS for Dokploy above before enabling this.
						</AlertBlock>
					)}
					<form onSubmit={onSubmit} className="flex flex-col gap-2">
						<Label htmlFor="mcp-resource-url">MCP server URL</Label>
						<div className="flex gap-2">
							<Input
								id="mcp-resource-url"
								placeholder="https://mcp.example.com/mcp"
								value={url}
								onChange={(event) => setUrl(event.target.value)}
								disabled={!canEdit}
							/>
							<Button
								type="submit"
								isLoading={isPending}
								disabled={!canEdit || url.trim() === (data.resourceUrl ?? "")}
							>
								Save
							</Button>
						</div>
						<p className="text-xs text-muted-foreground">
							{canEdit
								? "The public address of the MCP server, exactly as clients enter it. Leave empty to turn this off and block every connected app."
								: "Set by the DOKPLOY_MCP_RESOURCE_URL environment variable."}
						</p>
					</form>
				</CardContent>
			</div>
		</Card>
	);
};
