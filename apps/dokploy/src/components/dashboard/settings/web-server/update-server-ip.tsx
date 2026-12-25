import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

export async function invalidateServerIpQueries(utils: {
	settings: {
		getWebServerSettings: { invalidate: () => Promise<unknown> };
		getIp: { invalidate: () => Promise<unknown> };
	};
}) {
	await Promise.all([
		utils.settings.getWebServerSettings.invalidate(),
		utils.settings.getIp.invalidate(),
	]);
}

export async function fetchCurrentPublicIp(
	refetchPublicIp: () => Promise<{ data?: string | null; isError?: boolean }>,
): Promise<string | null> {
	const result = await refetchPublicIp();
	if (result.isError || !result.data) {
		return null;
	}
	return result.data;
}

export async function submitServerIp({
	serverIp,
	isFetchingPublicIp,
	mutateAsync,
	utils,
}: {
	serverIp: string;
	isFetchingPublicIp: boolean;
	mutateAsync: (input: { serverIp: string }) => Promise<unknown>;
	utils: Parameters<typeof invalidateServerIpQueries>[0];
}): Promise<boolean> {
	if (isFetchingPublicIp) {
		return false;
	}
	await mutateAsync({ serverIp });
	await invalidateServerIpQueries(utils);
	return true;
}

const schema = z.object({
	serverIp: z.string(),
});

type Schema = z.infer<typeof schema>;

interface Props {
	children?: React.ReactNode;
	serverId?: string;
}

export const UpdateServerIp = ({ children }: Props) => {
	const [isOpen, setIsOpen] = useState(false);

	const utils = api.useUtils();
	const { data } = api.settings.getWebServerSettings.useQuery();
	const { refetch: refetchPublicIp, isFetching: isFetchingPublicIp } =
		api.server.publicIp.useQuery(undefined, { enabled: false });

	const { mutateAsync, isPending, error, isError } =
		api.settings.updateServerIp.useMutation();

	const form = useForm<Schema>({
		defaultValues: {
			serverIp: data?.serverIp || "",
		},
		resolver: zodResolver(schema),
	});

	useEffect(() => {
		if (data) {
			form.reset({
				serverIp: data.serverIp || "",
			});
		}
	}, [form, form.reset, data]);

	const setCurrentIp = async () => {
		const currentIp = await fetchCurrentPublicIp(refetchPublicIp);
		if (!currentIp) {
			toast.error("Error fetching current public IP");
			return;
		}
		form.setValue("serverIp", currentIp, { shouldDirty: true });
	};

	const onSubmit = async (data: Schema) => {
		try {
			const submitted = await submitServerIp({
				serverIp: data.serverIp,
				isFetchingPublicIp,
				mutateAsync,
				utils,
			});
			if (!submitted) return;
			toast.success("Server IP Updated");
			setIsOpen(false);
		} catch {
			toast.error("Error updating the IP of the server");
		}
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Update Server IP</DialogTitle>
					<DialogDescription>Update the IP of the server</DialogDescription>
				</DialogHeader>
				{isError && <AlertBlock type="error">{error?.message}</AlertBlock>}

				<Form {...form}>
					<form
						id="hook-form-update-server-ip"
						onSubmit={form.handleSubmit(onSubmit)}
					>
						<FormField
							control={form.control}
							name="serverIp"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Server IP</FormLabel>
									<FormControl className="flex gap-2">
										<div>
											<Input {...field} />

											<TooltipProvider delayDuration={0}>
												<Tooltip>
													<TooltipTrigger asChild>
														<Button
															variant="secondary"
															type="button"
															disabled={isFetchingPublicIp}
															onClick={setCurrentIp}
														>
															<RefreshCw
																className={cn(
																	"size-4 text-muted-foreground",
																	isFetchingPublicIp && "animate-spin",
																)}
															/>
														</Button>
													</TooltipTrigger>
													<TooltipContent
														side="left"
														sideOffset={5}
														className="max-w-44"
													>
														<p>Set current public IP</p>
													</TooltipContent>
												</Tooltip>
											</TooltipProvider>
										</div>
									</FormControl>
									<pre>
										<FormMessage />
									</pre>
								</FormItem>
							)}
						/>
					</form>

					<DialogFooter>
						<Button
							isLoading={isPending}
							disabled={isPending || isFetchingPublicIp}
							form="hook-form-update-server-ip"
							type="submit"
						>
							Update
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
