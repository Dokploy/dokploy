import copy from "copy-to-clipboard";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";

export const CopyIpButton = ({ ip }: { ip: string }) => {
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return;
		const timeout = setTimeout(() => setCopied(false), 2000);
		return () => clearTimeout(timeout);
	}, [copied]);

	return (
		<button
			type="button"
			aria-label={copied ? "IP address copied" : `Copy IP address ${ip}`}
			title={copied ? "Copied" : "Copy IP address"}
			className="inline-flex cursor-pointer items-center gap-1 rounded-sm align-bottom transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
			onClick={() => setCopied(copy(ip))}
		>
			{ip}
			{copied ? (
				<CheckIcon className="size-3 text-emerald-500" />
			) : (
				<CopyIcon className="size-3" />
			)}
		</button>
	);
};
