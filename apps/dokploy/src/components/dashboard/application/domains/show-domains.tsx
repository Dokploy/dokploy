import {
	ArrowUpRight,
	GlobeIcon,
	Loader2,
	Pencil,
	Plus,
	Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Switch } from "~/components/ui/switch";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { DnsHelperModal } from "./dns-helper-modal";
import { AddDomain } from "./handle-domain";
import { HandleForwardAuth } from "./handle-forward-auth";
import { COMPOSE_REDEPLOY_TOAST, ComposeRedeployAlert } from "./redeploy-hint";

export type ValidationState = {
	isLoading: boolean;
	isValid?: boolean;
	error?: string;
	resolvedIp?: string;
	message?: string;
	cdnProvider?: string;
	ipMismatch?: boolean;
};

export type ValidationStates = Record<string, ValidationState>;

interface Props {
	id: string;
	type: "application" | "compose";
}

export const ShowDomains = ({ id, type }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCreateDomain = permissions?.domain.create ?? false;
	const canDeleteDomain = permissions?.domain.delete ?? false;
	const { data: application } =
		type === "application"
			? api.application.one.useQuery(
					{
						applicationId: id,
					},
					{
						enabled: !!id,
					},
				)
			: api.compose.one.useQuery(
					{
						composeId: id,
					},
					{
						enabled: !!id,
					},
				);
	const [validationStates, setValidationStates] = useState<ValidationStates>(
		{},
	);
	const { data: ip } = api.settings.getIp.useQuery();

	const {
		data,
		refetch,
		isLoading: isLoadingDomains,
	} = type === "application"
		? api.domain.byApplicationId.useQuery(
				{
					applicationId: id,
				},
				{
					enabled: !!id,
				},
			)
		: api.domain.byComposeId.useQuery(
				{
					composeId: id,
				},
				{
					enabled: !!id,
				},
			);

	const { mutateAsync: validateDomain } =
		api.domain.validateDomain.useMutation();
	const { mutateAsync: deleteDomain, isPending: isRemoving } =
		api.domain.delete.useMutation();
	const { mutateAsync: toggleEnable, isPending: isToggling } =
		api.domain.toggleEnable.useMutation();

	const handleToggleEnable = async (domainId: string) => {
		try {
			const result = await toggleEnable({ domainId });
			refetch();
			toast.success(
				result.enabled ? "Domain enabled" : "Domain disabled",
				result.requiresRedeploy
					? { description: COMPOSE_REDEPLOY_TOAST }
					: undefined,
			);
		} catch {
			toast.error("Error updating the domain");
		}
	};

	const handleDeleteDomain = async (domainId: string) => {
		try {
			await deleteDomain({ domainId });
			refetch();
			toast.success(
				"Domain deleted successfully",
				type === "compose"
					? { description: COMPOSE_REDEPLOY_TOAST }
					: undefined,
			);
		} catch {
			toast.error("Error deleting domain");
		}
	};

	const handleValidateDomain = async (host: string) => {
		setValidationStates((prev) => ({
			...prev,
			[host]: { isLoading: true },
		}));

		try {
			const result = await validateDomain({
				domain: host,
				serverId: application?.serverId ?? undefined,
			});

			setValidationStates((prev) => ({
				...prev,
				[host]: {
					isLoading: false,
					isValid: result.isValid,
					error: result.error,
					resolvedIp: result.resolvedIp,
					cdnProvider: result.cdnProvider,
					ipMismatch: result.ipMismatch,
					message: result.error && result.isValid ? result.error : undefined,
				},
			}));
		} catch (err) {
			const error = err as Error;
			setValidationStates((prev) => ({
				...prev,
				[host]: {
					isLoading: false,
					isValid: false,
					error: error.message || "Failed to validate domain",
				},
			}));
		}
	};

	const serverIp = application?.server?.ipAddress?.toString() || ip?.toString();

	const addButton = canCreateDomain && (
		<AddDomain id={id} type={type}>
			<Button size="xs">
				<Plus className="size-3.5" /> Add domain
			</Button>
		</AddDomain>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Domains</CardTitle>
				{!!data?.length && addButton}
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				{type === "compose" && !!data?.length && <ComposeRedeployAlert />}
				{isLoadingDomains ? (
					<ListLoader rows={2} />
				) : !data?.length ? (
					<EmptyState
						icon={GlobeIcon}
						title="No domains yet"
						description="Add a domain to reach this service from the internet."
						action={addButton}
					/>
				) : (
					<div className="overflow-hidden rounded-lg border border-v2-line-2">
						{data.map((item) => (
							<DomainRow
								key={item.domainId}
								item={item}
								validation={validationStates[item.host]}
								onValidate={() => handleValidateDomain(item.host)}
								actions={
									<>
										{!item.host.includes("sslip.io") && (
											<DnsHelperModal
												domain={{
													host: item.host,
													https: item.https,
													path: item.path || undefined,
												}}
												serverIp={serverIp}
											/>
										)}
										{canCreateDomain && type === "application" && (
											<HandleForwardAuth
												domainId={item.domainId}
												applicationId={id}
											/>
										)}
										{canCreateDomain && (
											<AddDomain id={id} type={type} domainId={item.domainId}>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-v2-muted"
													aria-label="Edit domain"
												>
													<Pencil className="size-3.5" />
												</Button>
											</AddDomain>
										)}
										{canDeleteDomain && (
											<DialogAction
												title="Delete domain"
												description={`${item.host} will stop routing to this service.`}
												type="destructive"
												onClick={() => handleDeleteDomain(item.domainId)}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-v2-muted hover:text-red-500"
													aria-label="Delete domain"
													isLoading={isRemoving}
												>
													<Trash2 className="size-3.5" />
												</Button>
											</DialogAction>
										)}
										{canCreateDomain && (
											<Switch
												checked={item.enabled}
												onCheckedChange={() =>
													handleToggleEnable(item.domainId)
												}
												disabled={isToggling}
												aria-label={
													item.enabled ? "Disable domain" : "Enable domain"
												}
												className="ml-1"
											/>
										)}
									</>
								}
							/>
						))}
					</div>
				)}
			</CardContent>
		</Card>
	);
};

type Domain =
	| RouterOutputs["domain"]["byApplicationId"][number]
	| RouterOutputs["domain"]["byComposeId"][number];

const DomainRow = ({
	item,
	validation,
	onValidate,
	actions,
}: {
	item: Domain;
	validation?: ValidationState;
	onValidate: () => void;
	actions: ReactNode;
}) => {
	const url = `${item.https ? "https" : "http"}://${item.host}${item.path ?? ""}`;
	const details = [
		item.serviceName,
		item.path && item.path !== "/" ? item.path : null,
		`:${item.port}`,
		item.https
			? `HTTPS${item.certificateType ? ` · ${item.certificateType}` : ""}`
			: "HTTP",
		...(item.middlewares ?? []),
	].filter(Boolean);

	return (
		<div
			className={cn(
				"flex items-center gap-3 border-b border-v2-line px-4 py-3 last:border-b-0",
				!item.enabled && "opacity-50",
			)}
		>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<a
					href={url}
					target="_blank"
					rel="noopener"
					className="flex min-w-0 items-center gap-1.5 text-sm font-medium hover:underline"
				>
					<span className="truncate">{item.host}</span>
					<ArrowUpRight className="size-3.5 shrink-0 text-v2-muted" />
				</a>
				<span className="truncate text-xs text-v2-muted">
					{details.join(" · ")}
				</span>
			</div>
			<DnsStatus validation={validation} onValidate={onValidate} />
			<div className="flex shrink-0 items-center gap-0.5">{actions}</div>
		</div>
	);
};

const DnsStatus = ({
	validation,
	onValidate,
}: {
	validation?: ValidationState;
	onValidate: () => void;
}) => {
	const state = validation?.isLoading
		? { label: "Checking", tone: "text-v2-muted" }
		: validation?.ipMismatch
			? { label: "Wrong IP", tone: "text-amber-500" }
			: validation?.isValid
				? {
						label: validation.cdnProvider
							? `Via ${validation.cdnProvider}`
							: "DNS ok",
						tone: "text-emerald-500",
					}
				: validation?.error
					? { label: "DNS error", tone: "text-red-500" }
					: { label: "Check DNS", tone: "text-v2-muted" };

	return (
		<TooltipProvider>
			<Tooltip>
				<TooltipTrigger asChild>
					<button
						type="button"
						onClick={onValidate}
						className={cn(
							"inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-v2-line-2 px-2 text-xs hover:bg-v2-hover",
							state.tone,
						)}
					>
						{validation?.isLoading ? (
							<Loader2 className="size-3 animate-spin" />
						) : (
							<span className="size-1.5 rounded-full bg-current" />
						)}
						{state.label}
					</button>
				</TooltipTrigger>
				{(validation?.error || validation?.message) && (
					<TooltipContent className="max-w-xs">
						{validation.message ?? validation.error}
					</TooltipContent>
				)}
			</Tooltip>
		</TooltipProvider>
	);
};
