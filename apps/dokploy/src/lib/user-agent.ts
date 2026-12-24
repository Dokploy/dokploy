export function describeAgent(ua: string | null) {
	if (!ua) return "Unknown";
	if (/curl\/|wget\/|node|axios|python|go-http/i.test(ua)) return "CLI";
	const browser = ua.includes("Edg/")
		? "Edge"
		: ua.includes("Firefox/")
			? "Firefox"
			: ua.includes("Chrome/")
				? "Chrome"
				: ua.includes("Safari/")
					? "Safari"
					: null;
	const os = /iPhone|iPad/.test(ua)
		? "iOS"
		: ua.includes("Android")
			? "Android"
			: ua.includes("Mac OS X")
				? "macOS"
				: ua.includes("Windows")
					? "Windows"
					: ua.includes("Linux")
						? "Linux"
						: null;
	if (!browser) return ua.slice(0, 40);
	return os ? `${browser} on ${os}` : browser;
}
