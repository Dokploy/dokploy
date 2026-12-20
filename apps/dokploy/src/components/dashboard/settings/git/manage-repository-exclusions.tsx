import { EyeOff, FolderGit2, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import {
	EmptyState,
	ListLoader,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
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
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { api } from "~/utils/api";

interface Props {
	gitProviderId: string;
}

export const ManageRepositoryExclusions = ({ gitProviderId }: Props) => {
	const [isOpen, setIsOpen] = useState(false);

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<TooltipProvider delayDuration={0}>
				<Tooltip>
					<TooltipTrigger asChild>
						<DialogTrigger asChild>
							<Button
								variant="ghost"
								size="icon-sm"
								className="text-muted-foreground hover:text-foreground"
								aria-label="Excluded repositories"
							>
								<EyeOff className="size-3.5" />
							</Button>
						</DialogTrigger>
					</TooltipTrigger>
					<TooltipContent>Excluded repositories</TooltipContent>
				</Tooltip>
			</TooltipProvider>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Excluded repositories</DialogTitle>
					<DialogDescription>
						Excluded repositories can't be selected as the source of an
						application or compose. Services already using one keep deploying.
					</DialogDescription>
				</DialogHeader>
				<ExclusionsEditor
					gitProviderId={gitProviderId}
					onClose={() => setIsOpen(false)}
				/>
			</DialogContent>
		</Dialog>
	);
};

const ExclusionsEditor = ({
	gitProviderId,
	onClose,
}: Props & { onClose: () => void }) => {
	const utils = api.useUtils();
	const { data, isPending, error } =
		api.gitProvider.repositoryExclusions.useQuery({ gitProviderId });
	const { mutateAsync, isPending: isSaving } =
		api.gitProvider.updateRepositoryExclusions.useMutation();
	const [search, setSearch] = useState("");
	const [edited, setEdited] = useState<Set<string> | null>(null);

	const saved = useMemo(
		() => new Set(data?.excludedRepositories.map((repo) => repo.id)),
		[data],
	);
	const selected = edited ?? saved;

	// Sorted by the saved state, not the live selection, so rows don't jump while toggling.
	const rows = useMemo(() => {
		if (!data) return [];
		const live = new Set(data.repositories.map((repo) => repo.id));
		const missing = data.excludedRepositories
			.filter((repo) => !live.has(repo.id))
			.map((repo) => ({ ...repo, missing: !data.listError }));
		return [
			...missing,
			...data.repositories.map((repo) => ({ ...repo, missing: false })),
		].sort(
			(a, b) =>
				Number(saved.has(b.id)) - Number(saved.has(a.id)) ||
				a.name.localeCompare(b.name),
		);
	}, [data, saved]);

	const visibleRows = useMemo(() => {
		const term = search.trim().toLowerCase();
		if (!term) return rows;
		return rows.filter((repo) => repo.name.toLowerCase().includes(term));
	}, [rows, search]);

	const toggle = (id: string, checked: boolean) => {
		const next = new Set(selected);
		if (checked) next.add(id);
		else next.delete(id);
		setEdited(next);
	};

	const onSave = async () => {
		await mutateAsync({
			gitProviderId,
			excludedRepositories: rows
				.filter((repo) => selected.has(repo.id))
				.map(({ id, name }) => ({ id, name })),
		})
			.then(async () => {
				toast.success("Excluded repositories updated");
				await Promise.all([
					utils.gitProvider.repositoryExclusions.invalidate({ gitProviderId }),
					utils.github.getGithubRepositories.invalidate(),
					utils.gitlab.getGitlabRepositories.invalidate(),
					utils.gitea.getGiteaRepositories.invalidate(),
					utils.bitbucket.getBitbucketRepositories.invalidate(),
				]);
				onClose();
			})
			.catch((err) => {
				toast.error(err?.message ?? "Error updating excluded repositories");
			});
	};

	if (error) {
		return <AlertBlock type="error">{error.message}</AlertBlock>;
	}

	if (isPending) {
		return <ListLoader rows={5} />;
	}

	return (
		<div className="flex flex-col gap-4">
			{data.listError && (
				<AlertBlock type="warning">
					Couldn't load the repositories from the provider: {data.listError}.
					Only the excluded ones are listed.
				</AlertBlock>
			)}
			<div className="flex items-center gap-3">
				<div className="relative flex-1">
					<Search className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
					<Input
						placeholder="Search repositories"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						className="pl-9"
					/>
				</div>
				<span className="whitespace-nowrap text-sm text-muted-foreground tabular-nums">
					{selected.size} excluded
				</span>
			</div>

			{visibleRows.length === 0 ? (
				<EmptyState
					icon={FolderGit2}
					title="No repositories found"
					description={
						search
							? "No repository matches your search."
							: "This provider has no repositories to exclude."
					}
				/>
			) : (
				<div className="max-h-[50vh] overflow-y-auto rounded-lg border border-border">
					{visibleRows.map((repo) => (
						<label
							key={repo.id}
							htmlFor={`exclude-${repo.id}`}
							className="flex cursor-pointer items-center gap-3 border-b border-border px-4 py-2.5 transition-colors last:border-b-0 hover:bg-muted"
						>
							<Checkbox
								id={`exclude-${repo.id}`}
								checked={selected.has(repo.id)}
								onCheckedChange={(checked) => toggle(repo.id, checked === true)}
							/>
							<span className="min-w-0 flex-1 truncate text-sm">
								{repo.name}
							</span>
							{repo.missing && (
								<StatusPill tone="warning">Not found</StatusPill>
							)}
						</label>
					))}
				</div>
			)}

			<DialogFooter>
				<Button variant="outline" onClick={onClose}>
					Cancel
				</Button>
				<Button onClick={onSave} isLoading={isSaving} disabled={!edited}>
					Save
				</Button>
			</DialogFooter>
		</div>
	);
};
