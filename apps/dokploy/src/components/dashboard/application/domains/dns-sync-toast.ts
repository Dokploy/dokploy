import { toast } from "sonner";

export interface DnsSyncOutcome {
	dnsSync?: {
		status: string;
		error: string | null;
		warnings: string[];
		changed: boolean;
	} | null;
}

export const showDnsSyncResult = ({ dnsSync }: DnsSyncOutcome) => {
	if (!dnsSync) {
		return;
	}
	if (dnsSync.status === "error" || dnsSync.status === "conflict") {
		toast.warning("DNS record not updated", {
			description: dnsSync.error ?? undefined,
		});
	} else if (dnsSync.status === "pending") {
		toast.info("The DNS provider is slow, the record will be updated shortly");
	} else if (dnsSync.changed) {
		toast.success("DNS record updated");
	}
	for (const warning of dnsSync.warnings) {
		toast.warning(warning);
	}
};
