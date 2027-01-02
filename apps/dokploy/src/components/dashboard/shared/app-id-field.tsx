import copy from "copy-to-clipboard";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";

/** The name Docker and other services know a service by. */
export const AppIdField = ({ appName }: { appName?: string }) => {
	if (!appName) return null;
	return (
		<div className="min-w-0 space-y-3">
			<Label asChild>
				<span>App ID</span>
			</Label>
			<div className="flex h-10 min-w-0 items-center gap-2 rounded-lg border border-input bg-muted/50 pr-1 pl-3">
				<span
					title={appName}
					className="min-w-0 flex-1 truncate font-mono text-[13px] text-muted-foreground"
				>
					{appName}
				</span>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					className="size-8 text-muted-foreground"
					aria-label="Copy app ID"
					onClick={() => {
						copy(appName);
						toast.success("App ID copied");
					}}
				>
					<Copy className="size-3.5" />
				</Button>
			</div>
		</div>
	);
};
