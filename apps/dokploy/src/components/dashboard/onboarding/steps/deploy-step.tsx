import copy from "copy-to-clipboard";
import {
	ArrowUpRightIcon,
	ChevronRight,
	ChevronRightIcon,
	CopyIcon,
	GlobeIcon,
	Loader2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { warnSkippedDomains } from "~/components/shared/skipped-domains-toast";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { OptionRow, OptionRows, ScreenHeading } from "../cloud/screen-heading";

interface Props {
	environmentId?: string;
	onNext: () => void;
}

const CURATED_TEMPLATES = [
	{
		id: "wordpress",
		name: "WordPress",
		description: "Website and blog",
		logo: "wordpress.png",
	},
	{
		id: "ghost",
		name: "Ghost",
		description: "Publishing platform",
		logo: "ghost.jpeg",
	},
	{
		id: "n8n",
		name: "n8n",
		description: "Workflow automation",
		logo: "n8n.png",
	},
	{
		id: "uptime-kuma",
		name: "Uptime Kuma",
		description: "Uptime monitoring",
		logo: "uptime-kuma.png",
	},
];

type Deploying = { kind: "app" | "template"; id: string; url: string };

export const DeployStep = ({ environmentId, onNext }: Props) => {
	const { data: isCloud = true } = api.settings.isCloud.useQuery();
	const { data: servers } = api.server.withSSHKey.useQuery();
	const serverId = servers?.[0]?.serverId;

	const [deploying, setDeploying] = useState<Deploying | null>(null);
	const [starting, setStarting] = useState<string | null>(null);

	const { mutateAsync: deployNginx } =
		api.application.deployNginxQuickstart.useMutation();
	const { mutateAsync: deployTemplate } =
		api.compose.deployTemplate.useMutation();
	const { mutateAsync: deployCompose } = api.compose.deploy.useMutation();
	const utils = api.useUtils();
	const { data: domainRestriction } = api.domain.restriction.useQuery();

	const { data: application } = api.application.one.useQuery(
		{ applicationId: deploying?.id ?? "" },
		{
			enabled: deploying?.kind === "app",
			refetchInterval: (query) => {
				const status = query.state.data?.applicationStatus;
				return status === "done" || status === "error" ? false : 2500;
			},
		},
	);
	const { data: compose } = api.compose.one.useQuery(
		{ composeId: deploying?.id ?? "" },
		{
			enabled: deploying?.kind === "template",
			refetchInterval: (query) => {
				const status = query.state.data?.composeStatus;
				return status === "done" || status === "error" ? false : 2500;
			},
		},
	);

	const status =
		deploying?.kind === "app"
			? application?.applicationStatus
			: compose?.composeStatus;

	if (!environmentId || (isCloud && !serverId)) {
		return (
			<section className="flex flex-col gap-5">
				<ScreenHeading title="Deploy something" />
				<AlertBlock type="info">
					{isCloud
						? "Needs a project and a server first."
						: "Needs a project first."}
				</AlertBlock>
				<Button onClick={onNext} className="w-fit">
					Continue
					<ChevronRight />
				</Button>
			</section>
		);
	}

	const handleNginx = async () => {
		setStarting("nginx");
		try {
			const res = await deployNginx({ environmentId, serverId });
			setDeploying({
				kind: "app",
				id: res.applicationId,
				url: res.domainUrl ?? "",
			});
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error deploying the app",
			);
		} finally {
			setStarting(null);
		}
	};

	const handleTemplate = async (id: string) => {
		setStarting(id);
		try {
			const composeResult = await deployTemplate({
				environmentId,
				serverId,
				id,
			});
			warnSkippedDomains(composeResult.skippedDomains);
			await deployCompose({ composeId: composeResult.composeId });
			const domains = await utils.domain.byComposeId.fetch({
				composeId: composeResult.composeId,
			});
			const domain = domains?.[0];
			setDeploying({
				kind: "template",
				id: composeResult.composeId,
				url: domain
					? `${domain.https ? "https" : "http"}://${domain.host}`
					: "",
			});
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error deploying the template",
			);
		} finally {
			setStarting(null);
		}
	};

	const rowTrailing = (id: string) =>
		starting === id ? (
			<Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
		) : (
			<ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-muted-foreground" />
		);

	if (deploying) {
		const isDone = status === "done";
		const isError = status === "error";

		return (
			<section className="flex flex-col gap-5">
				<ScreenHeading
					title={
						isDone
							? "It's live"
							: isError
								? "Something went wrong"
								: "Building your app…"
					}
				>
					{isDone && !deploying.url
						? domainRestriction
							? "No domain yet. Add an allowed one in Domains."
							: "No domain yet. Add one in Domains."
						: isError
							? "Check the logs in the dashboard."
							: !isDone
								? "Takes a minute or two."
								: null}
				</ScreenHeading>

				{isDone && deploying.url && (
					<div className="flex items-center gap-2.5 rounded-lg border border-border bg-background py-1.5 pr-1.5 pl-3.5">
						<span className="size-2 shrink-0 rounded-full bg-green-600 dark:bg-green-500" />
						<span className="min-w-0 flex-1 truncate font-sans text-[13px]">
							{deploying.url}
						</span>
						<div className="flex shrink-0 items-center gap-1">
							<Button
								aria-label="Copy URL"
								variant="ghost"
								size="icon"
								className="size-8"
								onClick={() => {
									copy(deploying.url);
									toast.success("Copied to clipboard");
								}}
							>
								<CopyIcon className="size-3.5" />
							</Button>
							<Button
								aria-label="Open URL"
								variant="ghost"
								size="icon"
								className="size-8"
								asChild
							>
								<a href={deploying.url} target="_blank" rel="noreferrer">
									<ArrowUpRightIcon className="size-3.5" />
								</a>
							</Button>
						</div>
					</div>
				)}

				<Button
					onClick={onNext}
					className="w-fit"
					disabled={!isDone && !isError}
				>
					Continue
					<ChevronRight />
				</Button>
			</section>
		);
	}

	return (
		<section className="flex flex-col gap-5">
			<ScreenHeading title="Ship something">Pick one to deploy.</ScreenHeading>
			<OptionRows>
				<OptionRow
					icon={<GlobeIcon className="size-4" />}
					title="Hello World"
					description="Live in seconds"
					trailing={rowTrailing("nginx")}
					onClick={() => !starting && handleNginx()}
				/>
				{CURATED_TEMPLATES.map((template) => (
					<OptionRow
						key={template.id}
						icon={
							<img
								src={`https://templates.dokploy.com/blueprints/${template.id}/${template.logo}`}
								alt=""
								className="size-4 object-contain"
							/>
						}
						title={template.name}
						description={template.description}
						trailing={rowTrailing(template.id)}
						onClick={() => !starting && handleTemplate(template.id)}
					/>
				))}
			</OptionRows>
		</section>
	);
};
