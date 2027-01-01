import type { RouterOutputs } from "~/utils/api";

type Source = Pick<
	RouterOutputs["application"]["one"] | RouterOutputs["compose"]["one"],
	| "owner"
	| "repository"
	| "gitlabPathNamespace"
	| "bitbucketOwner"
	| "bitbucketRepository"
	| "bitbucketRepositorySlug"
	| "giteaOwner"
	| "giteaRepository"
	| "azureDevopsProject"
	| "azureDevopsRepository"
	| "customGitUrl"
> & {
	sourceType: string;
	github: { githubUrl: string } | null;
	gitlab: { gitlabUrl: string } | null;
	gitea: { giteaUrl: string } | null;
	azureDevops: { organizationUrl: string } | null;
};

const join = (...parts: (string | null | undefined)[]) =>
	parts.every(Boolean) ? parts.join("/") : undefined;

const fromCustomUrl = (value: string) => {
	// git@host:owner/repo.git has no protocol, so URL can't read it.
	const scp = /^[^@/\s]+@([^:/\s]+):(?!\/\/)\/?(.+)$/.exec(value.trim());
	let url: URL;
	try {
		url = new URL(scp ? `ssh://${scp[1]}/${scp[2]}` : value.trim());
	} catch {
		return;
	}
	const path = url.pathname.replace(/^\/|\/$|(\.git)?\/?$/g, "");
	if (url.protocol === "ssh:") return `https://${url.hostname}/${path}`;
	// Built from its parts, as the URL can carry a user and token.
	return `${url.protocol}//${url.host}/${path}`;
};

const resolve = (source: Source) => {
	const on = (base?: string, path?: string | null) =>
		join(base?.replace(/\/+$/, ""), path);
	switch (source.sourceType) {
		case "github":
			return on(
				source.github?.githubUrl,
				join(source.owner, source.repository),
			);
		case "gitlab":
			return on(source.gitlab?.gitlabUrl, source.gitlabPathNamespace);
		case "bitbucket":
			return on(
				"https://bitbucket.org",
				join(
					source.bitbucketOwner,
					source.bitbucketRepositorySlug || source.bitbucketRepository,
				),
			);
		case "gitea":
			return on(
				source.gitea?.giteaUrl,
				join(source.giteaOwner, source.giteaRepository),
			);
		case "azure-devops": {
			const { azureDevopsProject: project, azureDevopsRepository: repo } =
				source;
			if (!project || !repo) return;
			return on(
				source.azureDevops?.organizationUrl,
				`${encodeURIComponent(project)}/_git/${encodeURIComponent(repo)}`,
			);
		}
		case "git":
			return source.customGitUrl
				? fromCustomUrl(source.customGitUrl)
				: undefined;
	}
};

export const getRepositoryUrl = (source: Source) => {
	const url = resolve(source);
	return url && /^https?:\/\//i.test(url) ? url : undefined;
};
