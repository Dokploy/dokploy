import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { CodeEditor } from "~/components/shared/code-editor";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";
import { UpdateTraefikConfig } from "./update-traefik-config";

interface Props {
	applicationId: string;
}

export const ShowTraefikConfig = ({ applicationId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canRead = permissions?.traefikFiles.read ?? false;
	const { data, isPending } = api.application.readTraefikConfig.useQuery(
		{
			applicationId,
		},
		{ enabled: !!applicationId && canRead },
	);

	const [open, setOpen] = useState(false);

	if (!canRead) return null;

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<div className="flex min-w-0 flex-col">
					<CardTitle>Traefik</CardTitle>
					<span className="text-xs text-muted-foreground">
						{isPending
							? "Loading…"
							: data
								? "Generated router config for this service"
								: "No config generated yet"}
					</span>
				</div>
				{data && (
					<div className="flex shrink-0 items-center gap-2">
						<Button
							variant="ghost"
							size="sm"
							className="text-muted-foreground"
							onClick={() => setOpen(!open)}
						>
							{open ? <EyeOff /> : <Eye />}
							{open ? "Hide config" : "View config"}
						</Button>
						<UpdateTraefikConfig applicationId={applicationId} />
					</div>
				)}
			</CardHeader>
			{data && open && (
				<CardContent>
					<div className="max-h-140 overflow-y-auto">
						<CodeEditor
							lineWrapping
							value={data}
							disabled
							className="font-mono"
						/>
					</div>
				</CardContent>
			)}
		</Card>
	);
};
