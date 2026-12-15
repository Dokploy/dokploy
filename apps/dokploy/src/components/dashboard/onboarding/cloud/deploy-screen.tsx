import {
	ArrowRightIcon,
	ArrowUpRightIcon,
	BoxIcon,
	GitBranchIcon,
	Loader2,
} from "lucide-react";
import { useEffect, useState } from "react";
import ConfettiExplosion from "react-confetti-explosion";
import { toast } from "sonner";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import {
	OptionRow,
	OptionRows,
	ScreenHeading,
	SectionLabel,
} from "./screen-heading";
import { trackOnboarding } from "./track";

const TEMPLATES = [
	{
		id: "wordpress",
		name: "WordPress",
		desc: "Website and blog",
		logo: "wordpress.png",
	},
	{ id: "n8n", name: "n8n", desc: "Workflow automation", logo: "n8n.png" },
	{
		id: "uptime-kuma",
		name: "Uptime Kuma",
		desc: "Uptime monitoring",
		logo: "uptime-kuma.png",
	},
	{
		id: "ghost",
		name: "Ghost",
		desc: "Publishing platform",
		logo: "ghost.jpeg",
	},
];

const OWN_OPTIONS = [
	{
		id: "git",
		icon: GitBranchIcon,
		title: "Git repository",
		desc: "GitHub, GitLab, any URL",
	},
	{
		id: "image",
		icon: BoxIcon,
		title: "Docker image",
		desc: "Public or private",
	},
];

const Radio = ({ selected }: { selected: boolean }) => (
	<span
		aria-hidden
		className={cn(
			"flex size-4 shrink-0 items-center justify-center rounded-full border",
			selected ? "border-v2-text" : "border-v2-line-2",
		)}
	>
		{selected && <span className="size-2 rounded-full bg-v2-text" />}
	</span>
);

export interface OnboardingProject {
	projectId: string;
	environmentId: string;
}

interface Props {
	onFinish: (project?: OnboardingProject) => Promise<void>;
	onDeployed: () => void;
}

interface StoredDeploy {
	templateId: string;
	project: OnboardingProject;
	deployment: { composeId: string; url: string };
}

const STORAGE_KEY = "dokploy-onboarding-deploy";

// A reload in the middle of the deploy would otherwise drop the result and
// offer to deploy a second template.
const readStoredDeploy = (): StoredDeploy | null => {
	try {
		return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
	} catch {
		return null;
	}
};

const storeDeploy = (value: StoredDeploy | null) => {
	try {
		if (value) {
			sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
		} else {
			sessionStorage.removeItem(STORAGE_KEY);
		}
	} catch {}
};

export const DeployScreen = ({ onFinish, onDeployed }: Props) => {
	const utils = api.useUtils();
	const { data: servers } = api.server.withSSHKey.useQuery();
	const serverId = servers?.[0]?.serverId;

	const { mutateAsync: createProject } = api.project.create.useMutation();
	const { mutateAsync: deployTemplate } =
		api.compose.deployTemplate.useMutation();
	const { mutateAsync: deployCompose } = api.compose.deploy.useMutation();

	const [stored] = useState(readStoredDeploy);
	const [templateId, setTemplateId] = useState(stored?.templateId ?? "");
	const [isStarting, setIsStarting] = useState(false);
	const [isLeaving, setIsLeaving] = useState<string | null>(null);
	const [project, setProject] = useState<OnboardingProject | null>(
		stored?.project ?? null,
	);
	const [deployment, setDeployment] = useState<{
		composeId: string;
		url: string;
	} | null>(stored?.deployment ?? null);

	const { data: compose, error: composeError } = api.compose.one.useQuery(
		{ composeId: deployment?.composeId ?? "" },
		{
			enabled: !!deployment,
			refetchInterval: (query) => {
				const status = query.state.data?.composeStatus;
				return status === "done" || status === "error" ? false : 2500;
			},
		},
	);
	const composeCode = composeError?.data?.code;
	const composeDenied =
		composeCode === "UNAUTHORIZED" || composeCode === "FORBIDDEN";
	const composeGone = composeCode === "NOT_FOUND" || composeDenied;
	useEffect(() => {
		if (!composeGone) return;
		storeDeploy(null);
		setDeployment(null);
		if (composeDenied) {
			setProject(null);
			setTemplateId("");
		}
	}, [composeGone, composeDenied]);

	const deployStatus = deployment ? compose?.composeStatus : undefined;

	useEffect(() => {
		if (deployStatus !== "done") return;
		storeDeploy(null);
		trackOnboarding("template_deploy_succeeded", { template: templateId });
		onDeployed();
	}, [deployStatus]);

	const isDeploying =
		!!deployment && deployStatus !== "done" && deployStatus !== "error";
	const template = TEMPLATES.find((item) => item.id === templateId);

	const ensureProject = async () => {
		if (project) return project;
		const existing = await utils.project.all.fetch();
		const first = existing?.[0];
		const firstEnvironment = first?.environments?.[0];
		if (first && firstEnvironment) {
			const found = {
				projectId: first.projectId,
				environmentId: firstEnvironment.environmentId,
			};
			setProject(found);
			return found;
		}
		const result = await createProject({
			name: "My first project",
			description: "",
		});
		await utils.project.all.invalidate();
		const created = {
			projectId: result.project.projectId,
			environmentId: result.environment?.environmentId ?? "",
		};
		setProject(created);
		return created;
	};

	const handleDeploy = async () => {
		if (!template || !serverId) return;
		trackOnboarding("first_deploy_option_chosen", {
			option: "template",
			template: template.id,
		});
		setIsStarting(true);
		try {
			const target = await ensureProject();
			const created = await deployTemplate({
				environmentId: target.environmentId,
				serverId,
				id: template.id,
			});
			await deployCompose({ composeId: created.composeId });
			const domains = await utils.domain.byComposeId.fetch({
				composeId: created.composeId,
			});
			const host = domains?.[0]?.host;
			const started = {
				composeId: created.composeId,
				url: host ? `http://${host}` : "",
			};
			storeDeploy({
				templateId: template.id,
				project: target,
				deployment: started,
			});
			setDeployment(started);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error deploying the template",
			);
		} finally {
			setIsStarting(false);
		}
	};

	const handleOwnCode = async (id: string) => {
		trackOnboarding("first_deploy_option_chosen", { option: id });
		setIsLeaving(id);
		try {
			const target = await ensureProject();
			storeDeploy(null);
			await onFinish(target);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error creating the project",
			);
			setIsLeaving(null);
		}
	};

	const locked = isStarting || isDeploying;

	const ownOptions = (
		<div
			className={cn(
				isLeaving !== null || locked ? "pointer-events-none opacity-60" : "",
			)}
		>
			<OptionRows>
				{OWN_OPTIONS.map((option) => (
					<OptionRow
						key={option.id}
						icon={<option.icon className="size-4" aria-hidden />}
						title={option.title}
						description={option.desc}
						trailing={
							isLeaving === option.id ? (
								<Loader2 className="size-4 shrink-0 animate-spin text-v2-muted" />
							) : (
								<ArrowRightIcon className="size-4 shrink-0 text-v2-faint transition-colors group-hover:text-v2-text" />
							)
						}
						onClick={() => handleOwnCode(option.id)}
					/>
				))}
			</OptionRows>
		</div>
	);

	if (deployment && deployStatus === "done") {
		return (
			<section className="flex flex-col gap-5">
				<div className="fixed inset-x-0 top-0 flex justify-center pointer-events-none">
					<ConfettiExplosion
						duration={3000}
						force={0.35}
						particleCount={200}
						width={1200}
						zIndex={60}
					/>
				</div>
				<ScreenHeading title={`${template?.name ?? "Your app"} is running`} />

				{deployment.url && (
					<a
						href={deployment.url}
						target="_blank"
						rel="noreferrer"
						className="flex items-center gap-2.5 rounded-lg border border-v2-line px-3.5 py-3 transition-colors hover:bg-foreground/[0.03]"
					>
						<span className="size-2 shrink-0 rounded-full bg-emerald-500" />
						<span className="truncate font-mono-v2 text-[13px] text-v2-text">
							{deployment.url}
						</span>
						<ArrowUpRightIcon className="ml-auto size-4 shrink-0 text-v2-muted" />
					</a>
				)}

				<div className="flex flex-col gap-2.5">
					<SectionLabel>Next, your own code</SectionLabel>
					{ownOptions}
				</div>

				<Button
					className="w-fit"
					isLoading={isLeaving === "dashboard"}
					onClick={async () => {
						setIsLeaving("dashboard");
						storeDeploy(null);
						await onFinish(project ?? undefined);
					}}
				>
					Go to my project
				</Button>
			</section>
		);
	}

	return (
		<section className="flex flex-col gap-5">
			<ScreenHeading title="Deploy something">
				Your server is connected.
			</ScreenHeading>

			<div className="flex flex-col gap-2.5">
				<SectionLabel>One-click template</SectionLabel>
				<div className={cn(locked && "pointer-events-none opacity-60")}>
					<OptionRows>
						{TEMPLATES.map((item) => (
							<OptionRow
								key={item.id}
								icon={
									<img
										src={`https://templates.dokploy.com/blueprints/${item.id}/${item.logo}`}
										alt=""
										className="size-4 object-contain"
									/>
								}
								title={item.name}
								description={item.desc}
								selected={templateId === item.id}
								trailing={<Radio selected={templateId === item.id} />}
								onClick={() => setTemplateId(item.id)}
							/>
						))}
					</OptionRows>
				</div>
				{deployStatus === "error" && (
					<AlertBlock type="error">
						Deploy failed. Try another template.
					</AlertBlock>
				)}
				{isDeploying ? (
					<div
						className="flex items-center gap-2.5 rounded-lg border border-v2-line px-3.5 py-3 text-[13px]"
						aria-live="polite"
					>
						<Loader2 className="size-4 shrink-0 animate-spin text-v2-muted" />
						<span className="text-v2-text">Deploying {template?.name}…</span>
					</div>
				) : (
					<Button
						className="mt-1.5 w-fit"
						isLoading={isStarting}
						disabled={!serverId || !template}
						onClick={handleDeploy}
					>
						{template ? `Deploy ${template.name}` : "Pick a template"}
					</Button>
				)}
			</div>

			<div className="flex flex-col gap-2.5 border-t border-v2-line pt-5">
				<SectionLabel>Or your own code</SectionLabel>
				{ownOptions}
			</div>
		</section>
	);
};
