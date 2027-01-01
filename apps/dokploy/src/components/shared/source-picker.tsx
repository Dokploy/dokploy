import { Link } from "@tanstack/react-router";
import { Pencil } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import {
	AzureDevopsIcon,
	BitbucketIcon,
	GiteaIcon,
	GithubIcon,
	GitIcon,
	GitlabIcon,
} from "~/components/icons/data-tools-icons";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

export type RepoProvider =
	| "github"
	| "gitlab"
	| "bitbucket"
	| "gitea"
	| "azure-devops"
	| "git";

export const REPO_PROVIDERS: Record<
	RepoProvider,
	{ label: string; icon: ReactNode }
> = {
	github: {
		label: "GitHub",
		icon: <GithubIcon className="size-4 fill-current text-current" />,
	},
	gitlab: {
		label: "GitLab",
		icon: <GitlabIcon className="size-4 fill-current text-current" />,
	},
	bitbucket: {
		label: "Bitbucket",
		icon: <BitbucketIcon className="size-4 fill-current text-current" />,
	},
	gitea: {
		label: "Gitea",
		icon: <GiteaIcon className="size-4 fill-current text-current" />,
	},
	"azure-devops": {
		label: "Azure DevOps",
		icon: <AzureDevopsIcon className="size-4" />,
	},
	git: { label: "Public Git URL", icon: <GitIcon className="size-4" /> },
};

export const isRepoProvider = (value?: string | null): value is RepoProvider =>
	!!value && value in REPO_PROVIDERS;

export const useConnectedRepoProviders = () => {
	const github = api.github.githubProviders.useQuery();
	const gitlab = api.gitlab.gitlabProviders.useQuery();
	const bitbucket = api.bitbucket.bitbucketProviders.useQuery();
	const gitea = api.gitea.giteaProviders.useQuery();
	const azure = api.azureDevops.azureDevopsProviders.useQuery();

	const connected: RepoProvider[] = [
		...(github.data?.length ? (["github"] as const) : []),
		...(gitlab.data?.length ? (["gitlab"] as const) : []),
		...(bitbucket.data?.length ? (["bitbucket"] as const) : []),
		...(gitea.data?.length ? (["gitea"] as const) : []),
		...(azure.data?.length ? (["azure-devops"] as const) : []),
		"git",
	];

	return {
		connected,
		isLoading:
			github.isPending ||
			gitlab.isPending ||
			bitbucket.isPending ||
			gitea.isPending ||
			azure.isPending,
	};
};

interface RepoFields {
	sourceType: string;
	owner?: string | null;
	repository?: string | null;
	branch?: string | null;
	gitlabPathNamespace?: string | null;
	gitlabBranch?: string | null;
	bitbucketOwner?: string | null;
	bitbucketRepository?: string | null;
	bitbucketBranch?: string | null;
	giteaOwner?: string | null;
	giteaRepository?: string | null;
	giteaBranch?: string | null;
	azureDevopsProject?: string | null;
	azureDevopsRepository?: string | null;
	azureDevopsBranch?: string | null;
	customGitUrl?: string | null;
	customGitBranch?: string | null;
}

const join = (repo: string | null | undefined, branch?: string | null) =>
	repo ? (branch ? `${repo} · ${branch}` : repo) : null;

export const repoSummary = (s: RepoFields): string | null => {
	switch (s.sourceType) {
		case "github":
			return join(s.repository && `${s.owner}/${s.repository}`, s.branch);
		case "gitlab":
			return join(s.gitlabPathNamespace, s.gitlabBranch);
		case "bitbucket":
			return join(
				s.bitbucketRepository && `${s.bitbucketOwner}/${s.bitbucketRepository}`,
				s.bitbucketBranch,
			);
		case "gitea":
			return join(
				s.giteaRepository && `${s.giteaOwner}/${s.giteaRepository}`,
				s.giteaBranch,
			);
		case "azure-devops":
			return join(
				s.azureDevopsRepository &&
					`${s.azureDevopsProject}/${s.azureDevopsRepository}`,
				s.azureDevopsBranch,
			);
		case "git":
			return join(s.customGitUrl, s.customGitBranch);
		default:
			return null;
	}
};

export const SourceSummary = ({
	icon,
	label,
	detail,
	repositoryUrl,
	onChange,
	children,
}: {
	icon: ReactNode;
	label: string;
	detail: string;
	repositoryUrl?: string;
	onChange?: () => void;
	children?: ReactNode;
}) => (
	<div className="flex items-center gap-3 rounded-lg border bg-card px-4 py-3">
		<span className="text-muted-foreground">{icon}</span>
		<div className="flex min-w-0 flex-1 items-baseline gap-2">
			<span className="shrink-0 text-sm font-medium">{label}</span>
			<span className="truncate text-sm text-muted-foreground">{detail}</span>
		</div>
		{repositoryUrl && (
			<a
				href={repositoryUrl}
				target="_blank"
				rel="noopener noreferrer"
				className="flex shrink-0 items-center gap-1 rounded-sm text-sm text-muted-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
			>
				{icon}
				<span className="@max-xl:sr-only">View Repository</span>
			</a>
		)}
		{children}
		{onChange && (
			<Button variant="outline" size="sm" onClick={onChange}>
				<Pencil />
				Change
			</Button>
		)}
	</div>
);

export const SourceKindTabs = <T extends string>({
	value,
	options,
	onChange,
}: {
	value: T;
	options: { value: T; label: string; icon: ReactNode }[];
	onChange: (value: T) => void;
}) => (
	<div className="inline-flex w-fit max-w-full gap-0.5 rounded-lg border border-border p-0.5">
		{options.map((o) => (
			<button
				key={o.value}
				type="button"
				onClick={() => onChange(o.value)}
				className={cn(
					"flex h-8 items-center gap-2 whitespace-nowrap rounded-md px-3 text-sm transition-colors max-sm:px-2 max-sm:text-[13px] max-sm:[&_svg]:hidden",
					value === o.value
						? "bg-foreground/10 font-medium text-foreground ring-1 ring-muted-foreground/30"
						: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
				)}
			>
				{o.icon}
				{o.label}
			</button>
		))}
	</div>
);

export const RepoProviderSelect = ({
	value,
	connected,
	onChange,
}: {
	value: RepoProvider;
	connected: RepoProvider[];
	onChange: (value: RepoProvider) => void;
}) => (
	<div className="flex flex-wrap items-center gap-3">
		<Select value={value} onValueChange={(v) => onChange(v as RepoProvider)}>
			<SelectTrigger className="h-9 w-[220px]">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{connected.map((p) => (
					<SelectItem key={p} value={p}>
						<span className="flex items-center gap-2">
							{REPO_PROVIDERS[p].icon}
							{REPO_PROVIDERS[p].label}
						</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
		<Link
			to="/settings/$section"
			params={{ section: "git-providers" }}
			className="text-sm text-muted-foreground hover:text-foreground"
		>
			Connect a provider
		</Link>
	</div>
);

/** Set while an already configured source is being changed, so its form can offer to go back. */
export const CancelSourceContext = createContext<(() => void) | undefined>(
	undefined,
);

export const CancelSourceButton = () => {
	const cancel = useContext(CancelSourceContext);
	if (!cancel) return null;
	return (
		<Button type="button" variant="secondary" onClick={cancel}>
			Cancel
		</Button>
	);
};
