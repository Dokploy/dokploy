import {
	isDnsAutomatableHost,
	VALID_HOSTNAME_REGEX,
} from "@dokploy/server/utils/hostname-validation";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import { dnsProviderIcons } from "~/components/icons/dns-provider-icons";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { SwitchRow } from "../schedules/schedule-fields";

export interface DnsFormFields {
	host: string;
	dnsEnabled?: boolean;
	dnsProviderId?: string;
	dnsProxied?: boolean;
	dnsReleaseRecord?: boolean;
}

type Plan = RouterOutputs["domain"]["planDns"];

const useDebounced = <T,>(value: T, delay: number) => {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(value), delay);
		return () => clearTimeout(timer);
	}, [value, delay]);
	return debounced;
};

export const isCandidateHost = (host: string) =>
	VALID_HOSTNAME_REGEX.test(host) &&
	host.includes(".") &&
	isDnsAutomatableHost(host);

const describePlan = (plan: Plan) => {
	switch (plan.action) {
		case "create":
			return { tone: "ok", text: `Will create A ${plan.host} → ${plan.ip}` };
		case "update":
			return {
				tone: "ok",
				text: `Will update A ${plan.host} from ${plan.existing.join(", ")} to ${plan.ip}`,
			};
		case "noop":
		case "adopt":
			return { tone: "ok", text: `${plan.host} already points to ${plan.ip}` };
		case "covered":
			return {
				tone: "ok",
				text: `Covered by a wildcard record that points to ${plan.ip}`,
			};
		case "conflict":
			return {
				tone: "warn",
				text: `${plan.reason}. Save, then use Replace in the DNS status, or point it manually.`,
			};
		case "error":
			return { tone: "error", text: plan.error };
	}
};

interface Props {
	form: UseFormReturn<any>;
	// Without a service the record is for the panel domain.
	serviceId?: string;
	serviceType?: "application" | "compose";
	hostField?: string;
	domainId?: string;
	// Only a new domain turns the switch on by itself when a zone matches.
	autoEnable?: boolean;
	isOpen: boolean;
	managedRecord?: { name: string; managed: boolean } | null;
	initialProviderId?: string | null;
}

export const ManageDnsRecord = ({
	form,
	serviceId,
	serviceType,
	hostField = "host",
	domainId,
	autoEnable = !domainId,
	isOpen,
	managedRecord,
	initialProviderId,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canRead = permissions?.dnsProvider.read ?? false;
	const canUpdate = permissions?.dnsProvider.update ?? false;

	const host = (form.watch(hostField) as string | undefined)?.trim() ?? "";
	const enabled = !!form.watch("dnsEnabled");
	const providerId = form.watch("dnsProviderId") as string | undefined;
	const proxied = !!form.watch("dnsProxied");
	const releaseRecord = form.watch("dnsReleaseRecord") !== false;
	const debouncedHost = useDebounced(host.toLowerCase(), 500);
	const hostReady = isCandidateHost(debouncedHost);

	const { data: candidates, isFetching: loadingCandidates } =
		api.domain.dnsCandidates.useQuery(
			{ host: debouncedHost, serviceId },
			{ enabled: isOpen && canRead && hostReady, staleTime: 60_000 },
		);

	const usable = (candidates ?? []).filter((candidate) => candidate.zoneName);
	const selected = usable.find(
		(candidate) => candidate.dnsProviderId === providerId,
	);

	useEffect(() => {
		if (
			!candidates ||
			initialProviderId ||
			!autoEnable ||
			form.getFieldState("dnsEnabled").isDirty
		) {
			return;
		}
		const first = usable[0];
		if (first && canUpdate) {
			form.setValue("dnsEnabled", true);
			form.setValue("dnsProviderId", first.dnsProviderId);
		} else if (!first) {
			form.setValue("dnsEnabled", false);
		}
	}, [candidates]);

	// Also when a new host is outside the zones of the provider the domain had.
	useEffect(() => {
		if (enabled && !selected && usable[0]) {
			form.setValue("dnsProviderId", usable[0].dnsProviderId);
		}
	}, [enabled, selected, candidates]);

	const {
		data: plan,
		isFetching: loadingPlan,
		error: planError,
		refetch: retryPlan,
	} = api.domain.planDns.useQuery(
		{
			host: debouncedHost,
			dnsProviderId: providerId ?? "",
			serviceId,
			serviceType,
			domainId: domainId || undefined,
		},
		{
			enabled: isOpen && canRead && enabled && !!selected && hostReady,
			staleTime: 15_000,
			retry: false,
		},
	);

	// Dokploy only changes the proxy of records it created.
	const proxyApplies =
		plan?.action === "create" ||
		((plan?.action === "noop" || plan?.action === "update") &&
			plan.record.managed);

	const wasManaged = !!initialProviderId;
	if (!canRead || (!wasManaged && (!hostReady || usable.length === 0))) {
		if (loadingCandidates && hostReady && canRead) {
			return (
				<p className="flex items-center gap-1.5 text-xs text-muted-foreground">
					<Loader2 className="size-3 animate-spin" /> Looking for a DNS zone
				</p>
			);
		}
		return null;
	}

	const zoneOwner = selected ?? usable[0];
	const unreadable = candidates?.find((candidate) => candidate.error);
	const description =
		wasManaged && !enabled
			? "Dokploy stops managing this record"
			: zoneOwner
				? `Zone ${zoneOwner.zoneName} in ${zoneOwner.name}`
				: unreadable
					? `Couldn't read the zones of ${unreadable.name}: ${unreadable.error}`
					: "No zone in your DNS providers contains this host";
	const summary = plan ? describePlan(plan) : null;
	const Icon = selected ? dnsProviderIcons[selected.providerType] : null;

	return (
		<div className="rounded-lg border border-border">
			<SwitchRow
				title="Manage DNS record"
				description={description}
				checked={enabled}
				onCheckedChange={(checked) => {
					if (!canUpdate) return;
					form.setValue("dnsEnabled", checked, { shouldDirty: true });
				}}
			/>
			{!canUpdate && (
				<p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
					You need the DNS provider update permission to change this.
				</p>
			)}
			{enabled && (
				<div className="flex flex-col gap-3 border-t border-border px-4 py-3">
					{usable.length > 1 && (
						<Select
							value={providerId}
							onValueChange={(value) =>
								form.setValue("dnsProviderId", value, { shouldDirty: true })
							}
							disabled={!canUpdate}
						>
							<SelectTrigger aria-label="DNS provider">
								<SelectValue placeholder="Select a DNS provider" />
							</SelectTrigger>
							<SelectContent>
								{usable.map((candidate) => (
									<SelectItem
										key={candidate.dnsProviderId}
										value={candidate.dnsProviderId}
									>
										{candidate.name} · {candidate.zoneName}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}
					<div className="flex items-start gap-2 text-xs">
						{!selected ? (
							<span className="text-muted-foreground">
								Pick a host inside one of your DNS zones
							</span>
						) : planError && !loadingPlan ? (
							<span className="flex items-start gap-1.5 text-destructive">
								<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
								<span>
									Couldn't check the zone: {planError.message}{" "}
									<button
										type="button"
										className="underline underline-offset-2"
										onClick={() => void retryPlan()}
									>
										Retry
									</button>
								</span>
							</span>
						) : loadingPlan || !summary ? (
							<span className="flex items-center gap-1.5 text-muted-foreground">
								<Loader2 className="size-3 animate-spin" /> Checking the zone
							</span>
						) : (
							<span
								className={cn(
									"flex items-start gap-1.5",
									summary.tone === "ok" && "text-foreground",
									summary.tone === "warn" &&
										"text-yellow-600 dark:text-yellow-500",
									summary.tone === "error" && "text-destructive",
								)}
							>
								{summary.tone === "ok" && Icon ? (
									<Icon className="mt-0.5 size-3.5 shrink-0" />
								) : (
									<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
								)}
								{summary.text}
							</span>
						)}
					</div>
					{plan?.warnings.map((warning) => (
						<p
							key={warning}
							className="flex items-start gap-1.5 text-xs text-yellow-600 dark:text-yellow-500"
						>
							<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
							{warning}
						</p>
					))}
					{selected?.providerType === "cloudflare" && proxyApplies && (
						<div className="-mx-4 border-t border-border">
							<SwitchRow
								title="Proxy through Cloudflare"
								description={
									proxied
										? "Set SSL/TLS to Full (strict) in Cloudflare; Flexible and Always Use HTTPS cause redirect loops and break Let's Encrypt."
										: "Traffic goes straight to your server"
								}
								checked={proxied}
								onCheckedChange={(checked) =>
									canUpdate &&
									form.setValue("dnsProxied", checked, { shouldDirty: true })
								}
							/>
						</div>
					)}
				</div>
			)}
			{wasManaged && !enabled && managedRecord?.managed && (
				<div className="flex items-center gap-2 border-t border-border px-4 py-3 text-xs">
					<Checkbox
						id="dns-release-record"
						checked={releaseRecord}
						onCheckedChange={(checked) =>
							form.setValue("dnsReleaseRecord", checked === true, {
								shouldDirty: true,
							})
						}
					/>
					<label htmlFor="dns-release-record">
						Delete the A record {managedRecord.name} from the DNS provider
					</label>
				</div>
			)}
		</div>
	);
};
