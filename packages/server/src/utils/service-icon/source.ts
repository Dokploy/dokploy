import { dirname, join, resolve } from "node:path/posix";
import { paths } from "@dokploy/server/constants";
import type { Application } from "@dokploy/server/services/application";
import type { Compose } from "@dokploy/server/services/compose";
import { quote } from "shell-quote";
import { getBuildAppDirectory } from "../filesystem/directory";
import { execAsyncRemote, execFileAsync } from "../process/execAsync";
import {
	iconHrefs,
	MAX_ICON_BYTES,
	MAX_SOURCE_BYTES,
	toIconDataUrl,
} from "./image";

const iconPaths = [
	...["", "public", "web/public", "static"].flatMap((dir) =>
		["svg", "ico", "png"].map((ext) => join(dir, `favicon.${ext}`)),
	),
	...["app", "src/app"].flatMap((dir) =>
		["favicon.ico", "favicon.png", "icon.svg", "icon.png", "icon.ico"].map(
			(name) => join(dir, name),
		),
	),
	"src/favicon.ico",
	"src/favicon.svg",
	"web/favicon.png",
	"assets/icon.svg",
	"assets/icon.png",
	"assets/logo.svg",
	"assets/logo.png",
];

const sourcePaths = [
	"index.html",
	"public/index.html",
	"src/index.html",
	"web/index.html",
	"app/routes/__root.tsx",
	"src/routes/__root.tsx",
	"app/root.tsx",
	"src/root.tsx",
];

type Checkout = {
	root: string;
	directories: string[];
	serverId: string | null;
};

export function serviceCheckout(
	service: Application | Compose,
): Checkout | null {
	if (service.sourceType === "docker" || service.sourceType === "raw")
		return null;
	if (
		!/^[\w.-]+$/.test(service.appName) ||
		[".", ".."].includes(service.appName)
	)
		return null;
	const application = "applicationId" in service;
	const serverId = (application && service.buildServerId) || service.serverId;
	const { APPLICATIONS_PATH, COMPOSE_PATH } = paths(!!serverId);
	const root = join(
		application ? APPLICATIONS_PATH : COMPOSE_PATH,
		service.appName,
		"code",
	);
	const dirs: string[] = [];
	if (application) {
		const build = getBuildAppDirectory(service);
		if (service.buildType === "dockerfile") {
			if (service.dockerContextPath)
				dirs.push(join(root, service.dockerContextPath));
			dirs.push(dirname(build));
		} else {
			dirs.push(build);
		}
	} else {
		dirs.push(dirname(join(root, service.composePath)));
	}
	dirs.push(root);
	const directories = [...new Set(dirs.map((dir) => resolve(dir)))].filter(
		(dir) => dir === root || dir.startsWith(`${root}/`),
	);
	return { root, directories, serverId };
}

// Batch probes into one SSH round trip. Check the opened descriptor so a
// swapped symlink can't redirect the read outside the checkout. `command exec`
// keeps a failed open from exiting the shell, as exec is a special builtin.
// Oversized images are skipped before they count against the image budget.
// The root is canonicalized because /proc reports the resolved path, and the
// Dokploy directory itself may sit behind a symlink.
const readCandidates = `
root=$1
shift
canonical=$(cd "$root" 2>/dev/null && pwd -P) || exit 0
index=0
images=0
sources=0
for file do
	i=$index
	index=$((index+1))
	[ -f "$file" ] || continue
	command exec 3< "$file" 2>/dev/null || continue
	[ "$(readlink /proc/self/fd/3)" = "$canonical\${file#"$root"}" ] || continue
	case "$file" in
		*.html|*.tsx)
			[ "$sources" -lt 4 ] || continue
			sources=$((sources+1))
			limit=${MAX_SOURCE_BYTES}
			;;
		*)
			[ "$images" -lt 3 ] || continue
			[ "$(($(wc -c <&3)))" -le ${MAX_ICON_BYTES} ] || continue
			command exec 3< "$file" 2>/dev/null || continue
			[ "$(readlink /proc/self/fd/3)" = "$canonical\${file#"$root"}" ] || continue
			images=$((images+1))
			limit=${MAX_ICON_BYTES}
			;;
	esac
	printf '%s ' "$i"
	head -c "$limit" <&3 | base64 | tr -d '\\n'
	printf '\\n'
done
`;

async function readFiles({ root, serverId }: Checkout, files: string[]) {
	const candidates = files.filter((file) => file.startsWith(`${root}/`));
	if (!candidates.length) return [];
	const args = ["-s", "--", root, ...candidates];
	const { stdout } = serverId
		? await execAsyncRemote(
				serverId,
				quote(["timeout", "5", "sh", ...args]),
				undefined,
				readCandidates,
			)
		: await execFileAsync("sh", args, {
				input: readCandidates,
				timeoutMs: 5000,
				maxBuffer: 4 * 1024 * 1024,
			});
	return stdout.split("\n").flatMap((line) => {
		const [index, data] = line.split(" ");
		const path = candidates[Number(index)];
		return path && data ? [{ path, bytes: Buffer.from(data, "base64") }] : [];
	});
}

function declaredIcons(source: string, path: string, directory: string) {
	const hrefs = iconHrefs(source);
	// React Router and TanStack can declare links as literal objects in the route.
	if (path.endsWith(".tsx")) {
		for (const [object] of source.matchAll(/\{[^{}]{1,1024}\}/g)) {
			if (!/\brel["']?\s*:\s*["'](?:shortcut\s+)?icon["']/i.test(object))
				continue;
			const href = object.match(/\bhref["']?\s*:\s*["']([^"']+)["']/)?.[1];
			if (href) hrefs.push(href);
			if (hrefs.length >= 8) break;
		}
	}
	return hrefs.flatMap((href) => {
		const file = href.split(/[?#]/, 1)[0];
		if (
			!file ||
			file.startsWith("//") ||
			file.split("/").includes("..") ||
			!/^[/\w.@+ -]+\.(?:ico|svg|png|jpe?g|webp|gif)$/i.test(file)
		)
			return [];
		const base = dirname(path);
		return [
			join(directory, "public", file),
			join(directory, file),
			file.startsWith("/") ? join(base, "public", file) : join(base, file),
		];
	});
}

export async function findSourceIcon(
	checkout: Checkout,
): Promise<string | null> {
	const { directories } = checkout;
	const files = directories.flatMap((dir) =>
		[...iconPaths, ...sourcePaths].map((file) => join(dir, file)),
	);
	const found = new Map(
		(await readFiles(checkout, files)).map(({ path, bytes }) => [path, bytes]),
	);
	for (const directory of directories) {
		for (const file of iconPaths) {
			const bytes = found.get(join(directory, file));
			const icon = bytes && toIconDataUrl(bytes);
			if (icon) return icon;
		}
		const declared = new Set<string>();
		for (const file of sourcePaths) {
			const path = join(directory, file);
			const source = found.get(path);
			if (!source) continue;
			for (const candidate of declaredIcons(
				source.toString(),
				path,
				directory,
			)) {
				declared.add(candidate);
			}
		}
		for (const { bytes } of await readFiles(checkout, [...declared])) {
			const icon = toIconDataUrl(bytes);
			if (icon) return icon;
		}
	}
	return null;
}
