import { Parser } from "htmlparser2";

export const MAX_ICON_BYTES = 256 * 1024;
export const MAX_SOURCE_BYTES = 128 * 1024;

export function iconHrefs(source: string): string[] {
	const hrefs = new Set<string>();
	new Parser({
		onopentag(name, { rel, href }) {
			if (
				name === "link" &&
				rel?.toLowerCase().split(/\s+/).includes("icon") &&
				href?.trim() &&
				href.length <= 1024 &&
				hrefs.size < 8
			) {
				hrefs.add(href.trim());
			}
		},
	}).end(source);
	return [...hrefs];
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// SPA fallback routes often serve the entire HTML page for /favicon.ico.
// Determine the type from the file itself, regardless of its URL or headers.
function imageType(bytes: Buffer): string | null {
	if (
		bytes.subarray(0, 8).equals(pngSignature) &&
		bytes.toString("ascii", 12, 16) === "IHDR"
	) {
		return "png";
	}
	if (bytes.length >= 22 && bytes.readUInt32LE(0) === 0x10000) {
		const count = bytes.readUInt16LE(4);
		const offset = bytes.readUInt32LE(18);
		const size = bytes.readUInt32LE(14);
		return count &&
			size &&
			offset >= 6 + count * 16 &&
			offset + size <= bytes.length
			? "x-icon"
			: null;
	}
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
		return "jpeg";
	if (/^GIF8[79]a/.test(bytes.toString("ascii", 0, 6))) return "gif";
	if (
		bytes.toString("ascii", 0, 4) === "RIFF" &&
		bytes.toString("ascii", 8, 12) === "WEBP"
	)
		return "webp";

	// Defense in depth only: icons must only ever be rendered through <img>,
	// where SVG scripts don't run.
	const svg = bytes
		.toString("utf8")
		.trim()
		.replace(/^<\?xml\s[^>]*\?>\s*/i, "")
		.replace(/<!--[\s\S]*?(?:-->|$)/g, "")
		.trim();
	if (
		/^<svg[\s/>]/i.test(svg) &&
		/<\/svg\s*>$|\/>$/i.test(svg) &&
		!/<(?:[\w.-]+:)?(?:script|foreignObject|iframe|object|embed)\b|<!ENTITY|<\?|[\s/"']on[\w-]+\s*=|javascript:/i.test(
			svg,
		)
	) {
		return "svg+xml";
	}
	return null;
}

export function toIconDataUrl(bytes: Buffer): string | null {
	if (!bytes.length || bytes.length > MAX_ICON_BYTES) return null;
	const type = imageType(bytes);
	return type ? `data:image/${type};base64,${bytes.toString("base64")}` : null;
}
