import { Link } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import { Copy, Eye, EyeOff } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { LOCAL_SERVER } from "~/components/dashboard/infrastructure/sections";
import { ListLoader } from "~/components/shared/list-states";
import { UpdateDatabasePassword } from "~/components/shared/update-database-password";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";

const MASK = "••••••••";

type Field = {
	label: string;
	value: string;
	secret?: boolean;
	copy?: boolean;
	action?: ReactNode;
};

type PortField = { key: string; label: string; value: number | null };

export function getServerIpLinkTarget(serverId?: string | null) {
	return {
		to: "/infrastructure/$serverId" as const,
		params: { serverId: serverId || LOCAL_SERVER },
	};
}

function ConnectionView({
	password,
	serverId,
	serverIp,
	internal,
	ports,
	externalUrls,
	onSavePorts,
}: {
	password: string;
	serverId?: string | null;
	serverIp?: string | null;
	internal: Field[];
	ports: PortField[];
	externalUrls: (ip: string) => Field[];
	onSavePorts: (ports: Record<string, number | null>) => Promise<unknown>;
}) {
	const { data: panelIp } = api.settings.getIp.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canEdit = !!permissions?.service.create;
	const ip = serverIp || panelIp;
	const [revealed, setRevealed] = useState(false);
	const [draft, setDraft] = useState<Record<string, string>>({});
	const [isSaving, setIsSaving] = useState(false);

	const portsKey = ports.map((p) => `${p.key}=${p.value ?? ""}`).join(",");
	useEffect(() => {
		setDraft(
			Object.fromEntries(ports.map((p) => [p.key, p.value?.toString() ?? ""])),
		);
	}, [portsKey]);

	const show = (field: Field) =>
		revealed
			? field.value
			: field.secret
				? MASK
				: password
					? field.value.replaceAll(password, MASK)
					: field.value;

	const isExposed = ports.some((p) => p.value);
	const isDirty = ports.some(
		(p) => (p.value?.toString() ?? "") !== draft[p.key],
	);

	const save = async () => {
		const parsed: Record<string, number | null> = {};
		for (const p of ports) {
			const raw = draft[p.key]?.trim() ?? "";
			const port = raw === "" ? null : Number(raw);
			if (
				port !== null &&
				(!Number.isInteger(port) || port < 1 || port > 65535)
			) {
				toast.error(`${p.label}: use a port between 1 and 65535`);
				return;
			}
			parsed[p.key] = port;
		}
		setIsSaving(true);
		await onSavePorts(parsed)
			.then(() => toast.success("Public access updated"))
			.catch((error: Error) => toast.error(error.message))
			.finally(() => setIsSaving(false));
	};

	const revealButton = (
		<Button
			variant="ghost"
			size="icon-sm"
			className="text-muted-foreground"
			aria-label={revealed ? "Hide secrets" : "Show secrets"}
			onClick={() => setRevealed((v) => !v)}
		>
			{revealed ? (
				<EyeOff className="size-3.5" />
			) : (
				<Eye className="size-3.5" />
			)}
		</Button>
	);

	return (
		<>
			<Card>
				<CardHeader className="flex flex-row items-center justify-between gap-4">
					<CardTitle>Internal connection</CardTitle>
					{revealButton}
				</CardHeader>
				<CardContent>
					<FieldList
						fields={
							canEdit
								? internal
								: internal.map((field) => ({ ...field, action: undefined }))
						}
						show={show}
					/>
				</CardContent>
			</Card>
			<Card>
				<CardHeader className="flex flex-row items-center justify-between gap-4">
					<CardTitle>Public access</CardTitle>
					<span className="text-xs text-muted-foreground">
						{isExposed ? "Exposed to the internet" : "Not exposed"}
					</span>
				</CardHeader>
				<CardContent className="flex flex-col gap-3">
					<div className="flex flex-wrap items-center gap-2">
						{ports.map((p) => (
							<div
								key={p.key}
								className="flex h-8 items-center overflow-hidden rounded-md border border-border bg-card text-sm focus-within:border-muted-foreground/30"
							>
								<span className="border-r border-border px-2.5 text-xs text-muted-foreground">
									{p.label}
								</span>
								<Input
									inputMode="numeric"
									aria-label={`${p.label} external port`}
									placeholder="Off"
									disabled={!canEdit}
									value={draft[p.key] ?? ""}
									onChange={(e) =>
										setDraft((d) => ({ ...d, [p.key]: e.target.value }))
									}
									className="h-8 w-20 rounded-none border-0 bg-transparent px-2.5 font-mono shadow-none focus-visible:ring-0"
								/>
							</div>
						))}
						{canEdit && (
							<Button
								size="xs"
								variant={isDirty ? "default" : "outline"}
								disabled={!isDirty}
								isLoading={isSaving}
								onClick={save}
							>
								Save
							</Button>
						)}
					</div>
					{isExposed &&
						(ip ? (
							<FieldList fields={externalUrls(ip)} show={show} />
						) : (
							<p className="text-xs text-yellow-600 dark:text-yellow-500">
								Set the{" "}
								<Link
									{...getServerIpLinkTarget(serverId)}
									className="underline"
								>
									server IP
								</Link>{" "}
								to get the public URL.
							</p>
						))}
				</CardContent>
			</Card>
		</>
	);
}

function FieldList({
	fields,
	show,
}: {
	fields: Field[];
	show: (field: Field) => string;
}) {
	return (
		<div className="overflow-hidden rounded-lg border border-border">
			{fields.map((field) => (
				<div
					key={field.label}
					className="grid grid-cols-[80px_minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 sm:grid-cols-[120px_minmax(0,1fr)_auto] sm:px-4"
				>
					<span className="text-xs text-muted-foreground">{field.label}</span>
					<span className="truncate font-mono text-[13px]">{show(field)}</span>
					<div className="flex items-center gap-0.5">
						{field.action}
						{field.copy !== false && (
							<Button
								variant="ghost"
								size="icon-xs"
								className="text-muted-foreground"
								aria-label={`Copy ${field.label.toLowerCase()}`}
								onClick={() => {
									copy(field.value);
									toast.success(`${field.label} copied`);
								}}
							>
								<Copy className="size-3.5" />
							</Button>
						)}
					</div>
				</div>
			))}
		</div>
	);
}

const passwordField = (
	label: string,
	value: string,
	onChange: (password: string) => Promise<unknown>,
	onDone: () => void,
): Field => ({
	label,
	value,
	secret: true,
	action: (
		<UpdateDatabasePassword
			label={label}
			onUpdatePassword={async (password) => {
				await onChange(password);
				toast.success(`${label} updated`);
				onDone();
			}}
		/>
	),
});

export function PostgresConnection({ id }: { id: string }) {
	const utils = api.useUtils();
	const { data } = api.postgres.one.useQuery({ postgresId: id });
	const changePassword = api.postgres.changePassword.useMutation();
	const savePort = api.postgres.saveExternalPort.useMutation();
	if (!data) return <ListLoader rows={4} />;
	const refresh = () => utils.postgres.one.invalidate({ postgresId: id });
	const url = (host: string, port: number | string) =>
		`postgresql://${data.databaseUser}:${data.databasePassword}@${host}:${port}/${data.databaseName}`;
	return (
		<ConnectionView
			password={data.databasePassword}
			serverId={data.serverId}
			serverIp={data.server?.ipAddress}
			internal={[
				{ label: "Host", value: data.appName },
				{ label: "Port", value: "5432" },
				{ label: "User", value: data.databaseUser },
				{ label: "Database", value: data.databaseName },
				passwordField(
					"Password",
					data.databasePassword,
					(password) =>
						changePassword.mutateAsync({ postgresId: id, password }),
					refresh,
				),
				{ label: "URL", value: url(data.appName, 5432) },
			]}
			ports={[{ key: "externalPort", label: "Port", value: data.externalPort }]}
			externalUrls={(ip) => [
				{ label: "URL", value: url(ip, data.externalPort ?? "") },
			]}
			onSavePorts={(ports) =>
				savePort
					.mutateAsync({
						postgresId: id,
						externalPort: ports.externalPort ?? null,
					})
					.then(refresh)
			}
		/>
	);
}

export function MysqlConnection({ id }: { id: string }) {
	const utils = api.useUtils();
	const { data } = api.mysql.one.useQuery({ mysqlId: id });
	const changePassword = api.mysql.changePassword.useMutation();
	const savePort = api.mysql.saveExternalPort.useMutation();
	if (!data) return <ListLoader rows={4} />;
	const refresh = () => utils.mysql.one.invalidate({ mysqlId: id });
	const url = (host: string, port: number | string) =>
		`mysql://${data.databaseUser}:${data.databasePassword}@${host}:${port}/${data.databaseName}`;
	return (
		<ConnectionView
			password={data.databasePassword}
			serverId={data.serverId}
			serverIp={data.server?.ipAddress}
			internal={[
				{ label: "Host", value: data.appName },
				{ label: "Port", value: "3306" },
				{ label: "User", value: data.databaseUser },
				{ label: "Database", value: data.databaseName },
				passwordField(
					"Password",
					data.databasePassword,
					(password) =>
						changePassword.mutateAsync({ mysqlId: id, password, type: "user" }),
					refresh,
				),
				passwordField(
					"Root password",
					data.databaseRootPassword,
					(password) =>
						changePassword.mutateAsync({ mysqlId: id, password, type: "root" }),
					refresh,
				),
				{ label: "URL", value: url(data.appName, 3306) },
			]}
			ports={[{ key: "externalPort", label: "Port", value: data.externalPort }]}
			externalUrls={(ip) => [
				{ label: "URL", value: url(ip, data.externalPort ?? "") },
			]}
			onSavePorts={(ports) =>
				savePort
					.mutateAsync({
						mysqlId: id,
						externalPort: ports.externalPort ?? null,
					})
					.then(refresh)
			}
		/>
	);
}

export function MariadbConnection({ id }: { id: string }) {
	const utils = api.useUtils();
	const { data } = api.mariadb.one.useQuery({ mariadbId: id });
	const changePassword = api.mariadb.changePassword.useMutation();
	const savePort = api.mariadb.saveExternalPort.useMutation();
	if (!data) return <ListLoader rows={4} />;
	const refresh = () => utils.mariadb.one.invalidate({ mariadbId: id });
	const url = (host: string, port: number | string) =>
		`mariadb://${data.databaseUser}:${data.databasePassword}@${host}:${port}/${data.databaseName}`;
	return (
		<ConnectionView
			password={data.databasePassword}
			serverId={data.serverId}
			serverIp={data.server?.ipAddress}
			internal={[
				{ label: "Host", value: data.appName },
				{ label: "Port", value: "3306" },
				{ label: "User", value: data.databaseUser },
				{ label: "Database", value: data.databaseName },
				passwordField(
					"Password",
					data.databasePassword,
					(password) =>
						changePassword.mutateAsync({
							mariadbId: id,
							password,
							type: "user",
						}),
					refresh,
				),
				passwordField(
					"Root password",
					data.databaseRootPassword,
					(password) =>
						changePassword.mutateAsync({
							mariadbId: id,
							password,
							type: "root",
						}),
					refresh,
				),
				{ label: "URL", value: url(data.appName, 3306) },
			]}
			ports={[{ key: "externalPort", label: "Port", value: data.externalPort }]}
			externalUrls={(ip) => [
				{ label: "URL", value: url(ip, data.externalPort ?? "") },
			]}
			onSavePorts={(ports) =>
				savePort
					.mutateAsync({
						mariadbId: id,
						externalPort: ports.externalPort ?? null,
					})
					.then(refresh)
			}
		/>
	);
}

export function MongoConnection({ id }: { id: string }) {
	const utils = api.useUtils();
	const { data } = api.mongo.one.useQuery({ mongoId: id });
	const changePassword = api.mongo.changePassword.useMutation();
	const savePort = api.mongo.saveExternalPort.useMutation();
	if (!data) return <ListLoader rows={4} />;
	const refresh = () => utils.mongo.one.invalidate({ mongoId: id });
	const params = `authSource=admin${data.replicaSets ? "" : "&directConnection=true"}`;
	const url = (host: string, port: number | string) =>
		`mongodb://${data.databaseUser}:${data.databasePassword}@${host}:${port}/?${params}`;
	return (
		<ConnectionView
			password={data.databasePassword}
			serverId={data.serverId}
			serverIp={data.server?.ipAddress}
			internal={[
				{ label: "Host", value: data.appName },
				{ label: "Port", value: "27017" },
				{ label: "User", value: data.databaseUser },
				passwordField(
					"Password",
					data.databasePassword,
					(password) => changePassword.mutateAsync({ mongoId: id, password }),
					refresh,
				),
				{ label: "URL", value: url(data.appName, 27017) },
			]}
			ports={[{ key: "externalPort", label: "Port", value: data.externalPort }]}
			externalUrls={(ip) => [
				{ label: "URL", value: url(ip, data.externalPort ?? "") },
			]}
			onSavePorts={(ports) =>
				savePort
					.mutateAsync({
						mongoId: id,
						externalPort: ports.externalPort ?? null,
					})
					.then(refresh)
			}
		/>
	);
}

export function RedisConnection({ id }: { id: string }) {
	const utils = api.useUtils();
	const { data } = api.redis.one.useQuery({ redisId: id });
	const changePassword = api.redis.changePassword.useMutation();
	const savePort = api.redis.saveExternalPort.useMutation();
	if (!data) return <ListLoader rows={4} />;
	const refresh = () => utils.redis.one.invalidate({ redisId: id });
	const url = (host: string, port: number | string) =>
		`redis://default:${data.databasePassword}@${host}:${port}`;
	return (
		<ConnectionView
			password={data.databasePassword}
			serverId={data.serverId}
			serverIp={data.server?.ipAddress}
			internal={[
				{ label: "Host", value: data.appName },
				{ label: "Port", value: "6379" },
				{ label: "User", value: "default" },
				passwordField(
					"Password",
					data.databasePassword,
					(password) => changePassword.mutateAsync({ redisId: id, password }),
					refresh,
				),
				{ label: "URL", value: url(data.appName, 6379) },
			]}
			ports={[{ key: "externalPort", label: "Port", value: data.externalPort }]}
			externalUrls={(ip) => [
				{ label: "URL", value: url(ip, data.externalPort ?? "") },
			]}
			onSavePorts={(ports) =>
				savePort
					.mutateAsync({
						redisId: id,
						externalPort: ports.externalPort ?? null,
					})
					.then(refresh)
			}
		/>
	);
}

export function LibsqlConnection({ id }: { id: string }) {
	const utils = api.useUtils();
	const { data } = api.libsql.one.useQuery({ libsqlId: id });
	const savePorts = api.libsql.saveExternalPorts.useMutation();
	if (!data) return <ListLoader rows={4} />;
	const refresh = () => utils.libsql.one.invalidate({ libsqlId: id });
	const url = (host: string, port: number | string) =>
		`http://${data.databaseUser}:${data.databasePassword}@${host}:${port}`;
	const isPrimary = data.sqldNode !== "replica";
	return (
		<ConnectionView
			password={data.databasePassword}
			serverId={data.serverId}
			serverIp={data.server?.ipAddress}
			internal={[
				{ label: "Host", value: data.appName },
				{ label: "Ports", value: "8080 · gRPC 5001 · admin 5000", copy: false },
				{ label: "User", value: data.databaseUser },
				{ label: "Password", value: data.databasePassword, secret: true },
				{
					label: "Node",
					value: `${data.sqldNode}${data.enableNamespaces ? " · namespaces" : ""}`,
					copy: false,
				},
				{ label: "URL", value: url(data.appName, 8080) },
				{ label: "Replication", value: url(data.appName, 5001) },
			]}
			ports={[
				{ key: "externalPort", label: "HTTP", value: data.externalPort },
				...(isPrimary
					? [
							{
								key: "externalGRPCPort",
								label: "gRPC",
								value: data.externalGRPCPort,
							},
						]
					: []),
				{
					key: "externalAdminPort",
					label: "Admin",
					value: data.externalAdminPort,
				},
			]}
			externalUrls={(ip) =>
				[
					data.externalPort && {
						label: "URL",
						value: url(ip, data.externalPort),
					},
					isPrimary &&
						data.externalGRPCPort && {
							label: "Replication",
							value: url(ip, data.externalGRPCPort),
						},
				].filter((f): f is Field => !!f)
			}
			onSavePorts={(ports) =>
				savePorts
					.mutateAsync({
						libsqlId: id,
						externalPort: ports.externalPort ?? null,
						externalGRPCPort: ports.externalGRPCPort ?? null,
						externalAdminPort: ports.externalAdminPort ?? null,
					})
					.then(refresh)
			}
		/>
	);
}
