import {
	Bookmark,
	BookText,
	CheckIcon,
	Globe,
	LayoutTemplate,
	ListFilter,
	Loader2,
	Plus,
	RotateCcw,
	Save,
	SearchIcon,
	Settings2,
	X,
} from "lucide-react";
import {
	memo,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { CreateMenuItemContent } from "~/components/dashboard/project/create-menu-item";
import { GithubIcon } from "~/components/icons/data-tools-icons";
import { AlertBlock } from "~/components/shared/alert-block";
import { warnSkippedDomains } from "~/components/shared/skipped-domains-toast";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

const TEMPLATE_BASE_URL_KEY = "dokploy_template_base_url";
const DEFAULT_BASE_URL = "https://templates.dokploy.com";
const PAGE_SIZE = 48;

type Template = RouterOutputs["compose"]["templates"][number];

interface Props {
	trigger?: React.ReactNode;
	onClose?: () => void;
	environmentId: string;
	baseUrl?: string;
}

export const AddTemplate = ({
	trigger,
	onClose,
	environmentId,
	baseUrl,
}: Props) => {
	const [open, setOpen] = useState(false);
	const wasOpen = useRef(false);
	useEffect(() => {
		if (wasOpen.current && !open) onClose?.();
		wasOpen.current = open;
	}, [open, onClose]);
	const [query, setQuery] = useState("");
	const deferredQuery = useDeferredValue(query);
	const [selectedTags, setSelectedTags] = useState<string[]>([]);
	const [showBookmarksOnly, setShowBookmarksOnly] = useState(false);
	const [limit, setLimit] = useState(PAGE_SIZE);
	const [selected, setSelected] = useState<Template | null>(null);
	const [customBaseUrl, setCustomBaseUrl] = useState<string | undefined>(() => {
		if (baseUrl) return baseUrl;
		if (typeof window !== "undefined") {
			return localStorage.getItem(TEMPLATE_BASE_URL_KEY) || undefined;
		}
		return undefined;
	});

	useEffect(() => {
		if (customBaseUrl) {
			localStorage.setItem(TEMPLATE_BASE_URL_KEY, customBaseUrl);
		} else {
			localStorage.removeItem(TEMPLATE_BASE_URL_KEY);
		}
	}, [customBaseUrl]);

	const {
		data,
		isLoading: isLoadingTemplates,
		error: errorTemplates,
		isError: isErrorTemplates,
	} = api.compose.templates.useQuery(
		{ baseUrl: customBaseUrl },
		{ enabled: open, staleTime: 5 * 60_000 },
	);
	const { data: tags } = api.compose.getTags.useQuery(
		{ baseUrl: customBaseUrl },
		{ enabled: open, staleTime: 5 * 60_000 },
	);
	const { data: bookmarkIds = [] } = api.user.getBookmarkedTemplates.useQuery(
		undefined,
		{ enabled: open },
	);

	const utils = api.useUtils();
	const { mutate: toggleBookmark } =
		api.user.toggleTemplateBookmark.useMutation({
			onMutate: async ({ templateId }) => {
				await utils.user.getBookmarkedTemplates.cancel();
				const previousBookmarks = utils.user.getBookmarkedTemplates.getData();
				utils.user.getBookmarkedTemplates.setData(undefined, (old = []) =>
					old.includes(templateId)
						? old.filter((id) => id !== templateId)
						: [...old, templateId],
				);
				return { previousBookmarks };
			},
			onError: (_err, _variables, context) => {
				if (context?.previousBookmarks) {
					utils.user.getBookmarkedTemplates.setData(
						undefined,
						context.previousBookmarks,
					);
				}
				toast.error("Failed to update bookmark");
			},
		});

	const templates = useMemo(() => {
		const q = deferredQuery.trim().toLowerCase();
		return (data ?? []).filter(
			(template) =>
				(selectedTags.length === 0 ||
					template.tags.some((tag) => selectedTags.includes(tag))) &&
				(!q ||
					template.name.toLowerCase().includes(q) ||
					template.description.toLowerCase().includes(q)) &&
				(!showBookmarksOnly || bookmarkIds.includes(template.id)),
		);
	}, [data, deferredQuery, selectedTags, showBookmarksOnly, bookmarkIds]);

	useEffect(() => {
		setLimit(PAGE_SIZE);
	}, [deferredQuery, selectedTags, showBookmarksOnly, customBaseUrl]);

	const sentinelRef = useRef<HTMLDivElement>(null);
	const hasMore = templates.length > limit;
	useEffect(() => {
		const el = sentinelRef.current;
		if (!el || !hasMore) return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry?.isIntersecting) setLimit((l) => l + PAGE_SIZE);
			},
			{ rootMargin: "400px" },
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, [hasMore]);

	const imageBase = customBaseUrl || DEFAULT_BASE_URL;
	const bookmarkSet = useMemo(() => new Set(bookmarkIds), [bookmarkIds]);

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			{trigger ? (
				<DialogTrigger asChild>{trigger}</DialogTrigger>
			) : (
				<DialogTrigger className="w-full">
					<DropdownMenuItem
						className="w-full cursor-pointer"
						onSelect={(e) => e.preventDefault()}
					>
						<CreateMenuItemContent icon={LayoutTemplate} label="Template" />
					</DropdownMenuItem>
				</DialogTrigger>
			)}
			<DialogContent className="flex h-[85vh] flex-col gap-0 p-0 sm:max-w-5xl">
				<DialogHeader className="gap-3 border-b border-border px-5 pt-5 pb-4">
					<DialogTitle className="flex items-baseline gap-2">
						Templates
						{data && (
							<span className="text-xs font-normal text-muted-foreground">
								{data.length}
							</span>
						)}
					</DialogTitle>
					<div className="flex items-center gap-2 pr-6">
						<div className="relative flex-1">
							<SearchIcon className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
							<Input
								autoFocus
								placeholder="Search templates"
								className="pl-9"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
							/>
						</div>
						<TagFilter
							tags={tags ?? []}
							selected={selectedTags}
							onChange={setSelectedTags}
						/>
						<Button
							variant="outline"
							size="icon"
							aria-label="Bookmarked only"
							aria-pressed={showBookmarksOnly}
							className={cn(
								"shrink-0",
								showBookmarksOnly && "border-muted-foreground/30 bg-muted",
							)}
							onClick={() => setShowBookmarksOnly(!showBookmarksOnly)}
						>
							<Bookmark
								className={cn("size-4", showBookmarksOnly && "fill-current")}
							/>
						</Button>
						<SourceSettings value={customBaseUrl} onChange={setCustomBaseUrl} />
					</div>
					{selectedTags.length > 0 && (
						<div className="flex flex-wrap gap-1.5">
							{selectedTags.map((tag) => (
								<Badge key={tag} variant="secondary" className="gap-1">
									{tag}
									<button
										type="button"
										aria-label={`Remove ${tag}`}
										onClick={() =>
											setSelectedTags(selectedTags.filter((t) => t !== tag))
										}
									>
										<X className="size-3" />
									</button>
								</Badge>
							))}
							<button
								type="button"
								className="text-xs text-muted-foreground hover:text-foreground"
								onClick={() => setSelectedTags([])}
							>
								Clear
							</button>
						</div>
					)}
				</DialogHeader>

				<div className="min-h-0 flex-1 overflow-y-auto p-5">
					{isErrorTemplates && (
						<AlertBlock type="error" className="mb-4">
							{errorTemplates?.message}
						</AlertBlock>
					)}
					{isLoadingTemplates ? (
						<div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
							<Loader2 className="size-4 animate-spin" />
							Loading templates
						</div>
					) : templates.length === 0 ? (
						<div className="flex h-full flex-col items-center justify-center gap-1 text-center">
							<p className="text-sm font-medium">No templates found</p>
							<p className="text-xs text-muted-foreground">
								{showBookmarksOnly
									? "Bookmark templates to find them here."
									: "Try another search or tag."}
							</p>
						</div>
					) : (
						<>
							<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
								{templates.slice(0, limit).map((template) => (
									<TemplateCard
										key={`${template.id}-${template.version}`}
										template={template}
										logo={`${imageBase}/blueprints/${template.id}/${template.logo}`}
										bookmarked={bookmarkSet.has(template.id)}
										onSelect={setSelected}
										onToggleBookmark={(templateId) =>
											toggleBookmark({ templateId })
										}
									/>
								))}
							</div>
							{hasMore && <div ref={sentinelRef} className="h-10" />}
						</>
					)}
				</div>

				<DeployTemplateDialog
					template={selected}
					logo={
						selected
							? `${imageBase}/blueprints/${selected.id}/${selected.logo}`
							: ""
					}
					environmentId={environmentId}
					baseUrl={customBaseUrl}
					onClose={() => setSelected(null)}
					onDeployed={() => {
						setSelected(null);
						setOpen(false);
					}}
				/>
			</DialogContent>
		</Dialog>
	);
};

const TemplateCard = memo(
	({
		template,
		logo,
		bookmarked,
		onSelect,
		onToggleBookmark,
	}: {
		template: Template;
		logo: string;
		bookmarked: boolean;
		onSelect: (template: Template) => void;
		onToggleBookmark: (templateId: string) => void;
	}) => (
		<div className="group relative [contain-intrinsic-size:auto_88px] [content-visibility:auto]">
			<button
				type="button"
				onClick={() => onSelect(template)}
				className="flex h-full w-full items-start gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:border-muted-foreground/30 hover:bg-accent"
			>
				<span className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-card">
					<img
						src={logo}
						alt=""
						loading="lazy"
						decoding="async"
						className="size-6 object-contain"
					/>
				</span>
				<span className="min-w-0 flex-1">
					<span className="flex items-baseline gap-2 pr-6">
						<span className="truncate text-sm font-medium">
							{template.name}
						</span>
						<span className="shrink-0 font-mono text-[11px] text-muted-foreground">
							{template.version}
						</span>
					</span>
					<span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
						{template.description}
					</span>
				</span>
			</button>
			<button
				type="button"
				aria-label={bookmarked ? "Remove bookmark" : "Bookmark"}
				onClick={() => onToggleBookmark(template.id)}
				className={cn(
					"absolute top-2.5 right-2.5 rounded p-1 text-muted-foreground transition-opacity hover:text-foreground",
					bookmarked
						? "opacity-100"
						: "opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100",
				)}
			>
				<Bookmark
					className={cn(
						"size-3.5",
						bookmarked && "fill-yellow-400 text-yellow-400",
					)}
				/>
			</button>
		</div>
	),
);

const TagFilter = ({
	tags,
	selected,
	onChange,
}: {
	tags: string[];
	selected: string[];
	onChange: (tags: string[]) => void;
}) => (
	<Popover modal>
		<PopoverTrigger asChild>
			<Button variant="outline" className="shrink-0 gap-2">
				<ListFilter className="size-4" />
				Tags
				{selected.length > 0 && (
					<span className="rounded bg-muted px-1.5 text-xs">
						{selected.length}
					</span>
				)}
			</Button>
		</PopoverTrigger>
		<PopoverContent className="w-56 p-0" align="end">
			<Command>
				<CommandInput placeholder="Search tag" className="h-9" />
				<CommandList className="max-h-80">
					<CommandEmpty>No tags found.</CommandEmpty>
					<CommandGroup>
						{tags.map((tag) => (
							<CommandItem
								key={tag}
								value={tag}
								onSelect={() =>
									onChange(
										selected.includes(tag)
											? selected.filter((t) => t !== tag)
											: [...selected, tag],
									)
								}
							>
								{tag}
								<CheckIcon
									className={cn(
										"ml-auto size-4",
										selected.includes(tag) ? "opacity-100" : "opacity-0",
									)}
								/>
							</CommandItem>
						))}
					</CommandGroup>
				</CommandList>
			</Command>
		</PopoverContent>
	</Popover>
);

const SourceSettings = ({
	value,
	onChange,
}: {
	value?: string;
	onChange: (value: string | undefined) => void;
}) => {
	const [draft, setDraft] = useState(value ?? "");
	return (
		<Popover onOpenChange={(isOpen) => isOpen && setDraft(value ?? "")}>
			<PopoverTrigger asChild>
				<Button
					variant="outline"
					size="icon"
					aria-label="Template source"
					className={cn("shrink-0", value && "border-muted-foreground/30")}
				>
					<Settings2 className="size-4" />
				</Button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-80">
				<form
					className="grid gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						onChange(draft.trim() || undefined);
					}}
				>
					<Label htmlFor="template-base-url">Template source</Label>
					<Input
						id="template-base-url"
						placeholder={DEFAULT_BASE_URL}
						value={draft}
						onChange={(e) => setDraft(e.target.value)}
					/>
					<div className="flex justify-end gap-2">
						{value && (
							<Button
								type="button"
								variant="ghost"
								size="xs"
								onClick={() => {
									setDraft("");
									onChange(undefined);
								}}
							>
								<RotateCcw />
								Reset
							</Button>
						)}
						<Button type="submit" size="xs">
							<Save />
							Apply
						</Button>
					</div>
				</form>
			</PopoverContent>
		</Popover>
	);
};

const DeployTemplateDialog = ({
	template,
	logo,
	environmentId,
	baseUrl,
	onClose,
	onDeployed,
}: {
	template: Template | null;
	logo: string;
	environmentId: string;
	baseUrl?: string;
	onClose: () => void;
	onDeployed: () => void;
}) => {
	const utils = api.useUtils();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: servers } = api.server.withSSHKey.useQuery();
	const [serverId, setServerId] = useState<string | undefined>(undefined);
	const { mutateAsync, isPending } = api.compose.deployTemplate.useMutation();

	const links = template
		? [
				{ href: template.links?.github, icon: GithubIcon, label: "GitHub" },
				{ href: template.links?.website, icon: Globe, label: "Website" },
				{ href: template.links?.docs, icon: BookText, label: "Docs" },
			].filter((link) => link.href)
		: [];

	const deploy = () => {
		if (!template) return;
		const promise = mutateAsync({
			serverId: serverId === "dokploy" ? undefined : serverId,
			environmentId,
			id: template.id,
			baseUrl,
		});
		toast.promise(promise, {
			loading: "Setting up...",
			success: ({ skippedDomains }) => {
				utils.environment.one.invalidate({ environmentId });
				onDeployed();
				warnSkippedDomains(skippedDomains);
				return `${template.name} created`;
			},
			error: (err) => err?.message || `Error creating ${template.name}`,
		});
	};

	return (
		<Dialog open={!!template} onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className="sm:max-w-md">
				{template && (
					<>
						<DialogHeader className="flex-row items-center gap-3 space-y-0">
							<span className="flex size-11 shrink-0 items-center justify-center rounded-md border border-border bg-card">
								<img src={logo} alt="" className="size-7 object-contain" />
							</span>
							<div className="min-w-0">
								<DialogTitle className="truncate">{template.name}</DialogTitle>
								<p className="font-mono text-xs text-muted-foreground">
									{template.version}
								</p>
							</div>
						</DialogHeader>
						<p className="text-sm text-muted-foreground">
							{template.description}
						</p>
						{template.tags.length > 0 && (
							<div className="flex flex-wrap gap-1.5">
								{template.tags.map((tag) => (
									<Badge key={tag} variant="secondary">
										{tag}
									</Badge>
								))}
							</div>
						)}
						{links.length > 0 && (
							<div className="flex gap-4">
								{links.map(({ href, icon: Icon, label }) => (
									<a
										key={label}
										href={href}
										target="_blank"
										rel="noopener noreferrer"
										className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
									>
										<Icon className="size-3.5" />
										{label}
									</a>
								))}
							</div>
						)}
						{servers && servers.length > 0 && (
							<div className="grid gap-2">
								<Label>Server</Label>
								<Select
									onValueChange={setServerId}
									defaultValue={!isCloud ? "dokploy" : undefined}
								>
									<SelectTrigger>
										<SelectValue
											placeholder={!isCloud ? "Dokploy" : "Select a server"}
										/>
									</SelectTrigger>
									<SelectContent>
										{!isCloud && (
											<SelectItem value="dokploy">Dokploy</SelectItem>
										)}
										{servers.map((server) => (
											<SelectItem key={server.serverId} value={server.serverId}>
												{server.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						)}
						<DialogFooter>
							<Button variant="secondary" onClick={onClose}>
								<X />
								Cancel
							</Button>
							<Button isLoading={isPending} onClick={deploy}>
								<Plus />
								Create
							</Button>
						</DialogFooter>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
};
