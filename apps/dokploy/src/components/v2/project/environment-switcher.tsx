import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";

interface Props {
	projectId: string;
	environmentId: string;
}

export const EnvironmentSwitcher = ({ projectId, environmentId }: Props) => {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const [creating, setCreating] = useState(false);
	const [name, setName] = useState("");
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: environments } = api.environment.byProjectId.useQuery({
		projectId,
	});
	const createEnvironment = api.environment.create.useMutation();
	const current = environments?.find((e) => e.environmentId === environmentId);

	const open = (id: string) =>
		navigate({
			to: "/v2/project/$projectId",
			params: { projectId },
			search: { environmentId: id },
		});

	const create = async () => {
		await createEnvironment
			.mutateAsync({ projectId, name: name.trim() })
			.then(async (environment) => {
				toast.success("Environment created");
				await utils.environment.byProjectId.invalidate({ projectId });
				setCreating(false);
				setName("");
				open(environment.environmentId);
			})
			.catch((error: Error) => toast.error(error.message));
	};

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button variant="outline" size="sm" className="h-8 gap-2 px-2.5">
						<span aria-hidden className="size-[7px] rounded-full bg-v2-ok" />
						{current?.name ?? "Environment"}
						<ChevronDownIcon className="size-3 text-v2-muted" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-56">
					{environments?.map((environment) => (
						<DropdownMenuItem
							key={environment.environmentId}
							onSelect={() => open(environment.environmentId)}
						>
							{environment.name}
							{environment.environmentId === environmentId && (
								<span className="v2-label ml-auto text-[10px] text-v2-faint">
									Current
								</span>
							)}
						</DropdownMenuItem>
					))}
					{permissions?.environment.create && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								className="text-v2-muted"
								onSelect={() => setCreating(true)}
							>
								<PlusIcon />
								New environment
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog open={creating} onOpenChange={setCreating}>
				<DialogContent className="sm:max-w-md">
					<DialogHeader>
						<DialogTitle>New environment</DialogTitle>
					</DialogHeader>
					<form
						className="flex flex-col gap-4"
						onSubmit={(e) => {
							e.preventDefault();
							create();
						}}
					>
						<Input
							autoFocus
							placeholder="staging"
							value={name}
							onChange={(e) => setName(e.target.value)}
						/>
						<DialogFooter>
							<Button
								type="submit"
								disabled={!name.trim()}
								isLoading={createEnvironment.isPending}
							>
								Create
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</>
	);
};
