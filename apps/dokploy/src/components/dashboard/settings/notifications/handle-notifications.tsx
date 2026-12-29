import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import {
	ChevronRight,
	Mail,
	Pencil,
	Plus,
	Send,
	Trash2,
	Webhook,
} from "lucide-react";
import { type ComponentType, useEffect, useState } from "react";
import { type Control, useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { SwitchRow } from "~/components/dashboard/application/schedules/schedule-fields";
import {
	DiscordIcon,
	GotifyIcon,
	LarkIcon,
	MailkubeIcon,
	MattermostIcon,
	NtfyIcon,
	PushoverIcon,
	ResendIcon,
	SlackIcon,
	TeamsIcon,
	TelegramIcon,
} from "~/components/icons/notification-icons";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ProjectScope } from "./project-scope";

const notificationBaseSchema = z.object({
	name: z.string().min(1, {
		message: "Name is required",
	}),
	appDeploy: z.boolean().default(false),
	appBuildError: z.boolean().default(false),
	databaseBackup: z.boolean().default(false),
	dokployBackup: z.boolean().default(false),
	volumeBackup: z.boolean().default(false),
	dokployRestart: z.boolean().default(false),
	dockerCleanup: z.boolean().default(false),
	serverThreshold: z.boolean().default(false),
	projectIds: z
		.array(z.string())
		.min(1, { message: "Select at least one project" })
		.nullish(),
});

export const notificationSchema = z.discriminatedUnion("type", [
	z
		.object({
			type: z.literal("slack"),
			webhookUrl: z.string().min(1, { message: "Webhook URL is required" }),
			channel: z.string().default(""),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("telegram"),
			botToken: z.string().min(1, { message: "Bot Token is required" }),
			chatId: z.string().min(1, { message: "Chat ID is required" }),
			messageThreadId: z.string().optional(),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("discord"),
			webhookUrl: z.string().min(1, { message: "Webhook URL is required" }),
			decoration: z.boolean().default(true),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("email"),
			smtpServer: z.string().min(1, { message: "SMTP Server is required" }),
			smtpPort: z.number().min(1, { message: "SMTP Port is required" }),
			username: z.string().min(1, { message: "Username is required" }),
			password: z.string().min(1, { message: "Password is required" }),
			fromAddress: z.string().min(1, { message: "From Address is required" }),
			toAddresses: z
				.array(
					z.string().trim().min(1, { message: "Email is required" }).email({
						message: "Email is invalid",
					}),
				)
				.min(1, { message: "At least one email is required" }),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("resend"),
			apiKey: z.string().min(1, { message: "API Key is required" }),
			fromAddress: z
				.string()
				.trim()
				.min(1, { message: "From Address is required" })
				.email({ message: "Email is invalid" }),
			toAddresses: z
				.array(
					z.string().trim().min(1, { message: "Email is required" }).email({
						message: "Email is invalid",
					}),
				)
				.min(1, { message: "At least one email is required" }),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("mailkube"),
			apiKey: z.string().min(1, { message: "API Key is required" }),
			fromAddress: z
				.string()
				.trim()
				.min(1, { message: "From Address is required" })
				.email({ message: "Email is invalid" }),
			toAddresses: z
				.array(
					z.string().trim().min(1, { message: "Email is required" }).email({
						message: "Email is invalid",
					}),
				)
				.min(1, { message: "At least one email is required" }),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("gotify"),
			serverUrl: z.string().min(1, { message: "Server URL is required" }),
			appToken: z.string().min(1, { message: "App Token is required" }),
			priority: z.number().min(1).max(10).default(5),
			decoration: z.boolean().default(true),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("ntfy"),
			serverUrl: z.string().min(1, { message: "Server URL is required" }),
			topic: z.string().min(1, { message: "Topic is required" }),
			accessToken: z.string().optional(),
			priority: z.number().min(1).max(5).default(3),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("mattermost"),
			webhookUrl: z.string().min(1, { message: "Webhook URL is required" }),
			channel: z.string().optional(),
			username: z.string().optional(),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("pushover"),
			userKey: z.string().min(1, { message: "User Key is required" }),
			apiToken: z.string().min(1, { message: "API Token is required" }),
			priority: z.number().min(-2).max(2).default(0),
			retry: z.number().min(30).nullish(),
			expire: z.number().min(1).max(10800).nullish(),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("custom"),
			endpoint: z.string().min(1, { message: "Endpoint URL is required" }),
			headers: z
				.array(
					z.object({
						key: z.string(),
						value: z.string(),
					}),
				)
				.optional()
				.default([]),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("lark"),
			webhookUrl: z.string().min(1, { message: "Webhook URL is required" }),
		})
		.merge(notificationBaseSchema),
	z
		.object({
			type: z.literal("teams"),
			webhookUrl: z.string().min(1, { message: "Webhook URL is required" }),
		})
		.merge(notificationBaseSchema),
]);

export const notificationsMap: Record<
	string,
	{ icon: ComponentType<{ className?: string }>; label: string }
> = {
	slack: { icon: SlackIcon, label: "Slack" },
	discord: { icon: DiscordIcon, label: "Discord" },
	telegram: { icon: TelegramIcon, label: "Telegram" },
	teams: { icon: TeamsIcon, label: "Teams" },
	email: { icon: Mail, label: "Email" },
	resend: { icon: ResendIcon, label: "Resend" },
	mailkube: { icon: MailkubeIcon, label: "Mailkube" },
	mattermost: { icon: MattermostIcon, label: "Mattermost" },
	lark: { icon: LarkIcon, label: "Lark" },
	gotify: { icon: GotifyIcon, label: "Gotify" },
	ntfy: { icon: NtfyIcon, label: "ntfy" },
	pushover: { icon: PushoverIcon, label: "Pushover" },
	custom: { icon: Webhook, label: "Webhook" },
};

const TextField = ({
	control,
	name,
	label,
	placeholder,
	description,
	type,
	className,
}: {
	control: Control<any>;
	name: string;
	label: string;
	placeholder?: string;
	description?: string;
	type?: string;
	className?: string;
}) => (
	<FormField
		control={control}
		name={name}
		render={({ field }) => (
			<FormItem className={className}>
				<FormLabel>{label}</FormLabel>
				<FormControl>
					<Input
						type={type}
						placeholder={placeholder}
						autoComplete="off"
						{...field}
						value={field.value ?? ""}
					/>
				</FormControl>
				{description && <FormDescription>{description}</FormDescription>}
				<FormMessage />
			</FormItem>
		)}
	/>
);

const toNumber = (value: string) => {
	const number = Number.parseInt(value, 10);
	return Number.isNaN(number) ? undefined : number;
};

export type NotificationSchema = z.infer<typeof notificationSchema>;

interface Props {
	notificationId?: string;
}

export const NOTIFICATION_EVENTS = [
	{ name: "appDeploy", label: "App deployed", scope: "all" },
	{ name: "appBuildError", label: "Build failed", scope: "all" },
	{ name: "databaseBackup", label: "Database backup", scope: "all" },
	{ name: "dokployBackup", label: "Dokploy backup", scope: "all" },
	{ name: "volumeBackup", label: "Volume backup", scope: "all" },
	{ name: "dockerCleanup", label: "Docker cleanup", scope: "all" },
	{ name: "dokployRestart", label: "Dokploy restarted", scope: "self-hosted" },
	{
		name: "serverThreshold",
		label: "Server threshold reached",
		scope: "cloud",
	},
] as const;

export const HandleNotifications = ({ notificationId }: Props) => {
	const utils = api.useUtils();
	const [visible, setVisible] = useState(false);
	const { data: isCloud } = api.settings.isCloud.useQuery();

	const { data: notification } = api.notification.one.useQuery(
		{
			notificationId: notificationId || "",
		},
		{
			enabled: !!notificationId,
		},
	);
	const { mutateAsync: testSlackConnection, isPending: isLoadingSlack } =
		api.notification.testSlackConnection.useMutation();
	const { mutateAsync: testTelegramConnection, isPending: isLoadingTelegram } =
		api.notification.testTelegramConnection.useMutation();
	const { mutateAsync: testDiscordConnection, isPending: isLoadingDiscord } =
		api.notification.testDiscordConnection.useMutation();
	const { mutateAsync: testEmailConnection, isPending: isLoadingEmail } =
		api.notification.testEmailConnection.useMutation();
	const { mutateAsync: testResendConnection, isPending: isLoadingResend } =
		api.notification.testResendConnection.useMutation();
	const { mutateAsync: testMailkubeConnection, isPending: isLoadingMailkube } =
		api.notification.testMailkubeConnection.useMutation();
	const { mutateAsync: testGotifyConnection, isPending: isLoadingGotify } =
		api.notification.testGotifyConnection.useMutation();
	const { mutateAsync: testNtfyConnection, isPending: isLoadingNtfy } =
		api.notification.testNtfyConnection.useMutation();
	const {
		mutateAsync: testMattermostConnection,
		isPending: isLoadingMattermost,
	} = api.notification.testMattermostConnection.useMutation();
	const { mutateAsync: testLarkConnection, isPending: isLoadingLark } =
		api.notification.testLarkConnection.useMutation();
	const { mutateAsync: testTeamsConnection, isPending: isLoadingTeams } =
		api.notification.testTeamsConnection.useMutation();
	const { mutateAsync: testCustomConnection, isPending: isLoadingCustom } =
		api.notification.testCustomConnection.useMutation();
	const { mutateAsync: testPushoverConnection, isPending: isLoadingPushover } =
		api.notification.testPushoverConnection.useMutation();

	const customMutation = notificationId
		? api.notification.updateCustom.useMutation()
		: api.notification.createCustom.useMutation();
	const slackMutation = notificationId
		? api.notification.updateSlack.useMutation()
		: api.notification.createSlack.useMutation();
	const telegramMutation = notificationId
		? api.notification.updateTelegram.useMutation()
		: api.notification.createTelegram.useMutation();
	const discordMutation = notificationId
		? api.notification.updateDiscord.useMutation()
		: api.notification.createDiscord.useMutation();
	const emailMutation = notificationId
		? api.notification.updateEmail.useMutation()
		: api.notification.createEmail.useMutation();
	const resendMutation = notificationId
		? api.notification.updateResend.useMutation()
		: api.notification.createResend.useMutation();
	const mailkubeMutation = notificationId
		? api.notification.updateMailkube.useMutation()
		: api.notification.createMailkube.useMutation();
	const gotifyMutation = notificationId
		? api.notification.updateGotify.useMutation()
		: api.notification.createGotify.useMutation();
	const ntfyMutation = notificationId
		? api.notification.updateNtfy.useMutation()
		: api.notification.createNtfy.useMutation();
	const mattermostMutation = notificationId
		? api.notification.updateMattermost.useMutation()
		: api.notification.createMattermost.useMutation();
	const larkMutation = notificationId
		? api.notification.updateLark.useMutation()
		: api.notification.createLark.useMutation();
	const teamsMutation = notificationId
		? api.notification.updateTeams.useMutation()
		: api.notification.createTeams.useMutation();
	const pushoverMutation = notificationId
		? api.notification.updatePushover.useMutation()
		: api.notification.createPushover.useMutation();

	const form = useForm({
		defaultValues: {
			type: "slack",
			webhookUrl: "",
			channel: "",
			name: "",
		},
		resolver: zodResolver(notificationSchema),
	});
	const type = form.watch("type");

	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "toAddresses" as never,
	});

	const {
		fields: headerFields,
		append: appendHeader,
		remove: removeHeader,
	} = useFieldArray({
		control: form.control,
		name: "headers" as never,
	});

	useEffect(() => {
		if (
			(type === "email" || type === "resend" || type === "mailkube") &&
			fields.length === 0
		) {
			append("");
		}
	}, [type, append, fields.length]);

	useEffect(() => {
		if (notification) {
			if (notification.notificationType === "slack") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					dockerCleanup: notification.dockerCleanup,
					webhookUrl: notification.slack?.webhookUrl,
					channel: notification.slack?.channel || "",
					name: notification.name,
					type: notification.notificationType,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "telegram") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					botToken: notification.telegram?.botToken,
					messageThreadId: notification.telegram?.messageThreadId || "",
					chatId: notification.telegram?.chatId,
					type: notification.notificationType,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "discord") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					webhookUrl: notification.discord?.webhookUrl,
					decoration: notification.discord?.decoration ?? undefined,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "email") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					smtpServer: notification.email?.smtpServer,
					smtpPort: notification.email?.smtpPort,
					username: notification.email?.username,
					password: notification.email?.password,
					toAddresses: notification.email?.toAddresses,
					fromAddress: notification.email?.fromAddress,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "resend") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					apiKey: notification.resend?.apiKey,
					toAddresses: notification.resend?.toAddresses,
					fromAddress: notification.resend?.fromAddress,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "mailkube") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					apiKey: notification.mailkube?.apiKey,
					toAddresses: notification.mailkube?.toAddresses,
					fromAddress: notification.mailkube?.fromAddress,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "gotify") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					appToken: notification.gotify?.appToken,
					decoration: notification.gotify?.decoration ?? undefined,
					priority: notification.gotify?.priority,
					serverUrl: notification.gotify?.serverUrl,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "ntfy") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					accessToken: notification.ntfy?.accessToken || "",
					topic: notification.ntfy?.topic,
					priority: notification.ntfy?.priority,
					serverUrl: notification.ntfy?.serverUrl,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "mattermost") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					webhookUrl: notification.mattermost?.webhookUrl,
					channel: notification.mattermost?.channel || "",
					username: notification.mattermost?.username || "",
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "lark") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					type: notification.notificationType,
					webhookUrl: notification.lark?.webhookUrl,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					volumeBackup: notification.volumeBackup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "teams") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					webhookUrl: notification.teams?.webhookUrl,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "custom") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					type: notification.notificationType,
					endpoint: notification.custom?.endpoint || "",
					headers: notification.custom?.headers
						? Object.entries(notification.custom.headers).map(
								([key, value]) => ({
									key,
									value,
								}),
							)
						: [],
					name: notification.name,
					volumeBackup: notification.volumeBackup,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			} else if (notification.notificationType === "pushover") {
				form.reset({
					appBuildError: notification.appBuildError,
					appDeploy: notification.appDeploy,
					dokployRestart: notification.dokployRestart,
					databaseBackup: notification.databaseBackup,
					dokployBackup: notification.dokployBackup,
					volumeBackup: notification.volumeBackup,
					type: notification.notificationType,
					userKey: notification.pushover?.userKey,
					apiToken: notification.pushover?.apiToken,
					priority: notification.pushover?.priority,
					retry: notification.pushover?.retry ?? undefined,
					expire: notification.pushover?.expire ?? undefined,
					name: notification.name,
					dockerCleanup: notification.dockerCleanup,
					serverThreshold: notification.serverThreshold,
					projectIds: notification.projectIds,
				});
			}
		} else {
			form.reset();
		}
	}, [form, form.reset, form.formState.isSubmitSuccessful, notification]);

	const activeMutation = {
		slack: slackMutation,
		telegram: telegramMutation,
		discord: discordMutation,
		email: emailMutation,
		resend: resendMutation,
		mailkube: mailkubeMutation,
		gotify: gotifyMutation,
		ntfy: ntfyMutation,
		mattermost: mattermostMutation,
		lark: larkMutation,
		teams: teamsMutation,
		custom: customMutation,
		pushover: pushoverMutation,
	};

	const onSubmit = async (data: NotificationSchema) => {
		const {
			appBuildError,
			appDeploy,
			dokployRestart,
			databaseBackup,
			dokployBackup,
			volumeBackup,
			dockerCleanup,
			serverThreshold,
			projectIds,
		} = data;
		let promise: Promise<unknown> | null = null;
		if (data.type === "slack") {
			promise = slackMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				webhookUrl: data.webhookUrl,
				channel: data.channel,
				name: data.name,
				dockerCleanup: dockerCleanup,
				slackId: notification?.slackId || "",
				notificationId: notificationId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "telegram") {
			promise = telegramMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				botToken: data.botToken,
				messageThreadId: data.messageThreadId || "",
				chatId: data.chatId,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				telegramId: notification?.telegramId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "discord") {
			promise = discordMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				webhookUrl: data.webhookUrl,
				decoration: data.decoration,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				discordId: notification?.discordId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "email") {
			promise = emailMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				smtpServer: data.smtpServer,
				smtpPort: data.smtpPort,
				username: data.username,
				password: data.password,
				fromAddress: data.fromAddress,
				toAddresses: data.toAddresses,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				emailId: notification?.emailId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "resend") {
			promise = resendMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				apiKey: data.apiKey,
				fromAddress: data.fromAddress,
				toAddresses: data.toAddresses,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				resendId: notification?.resendId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "mailkube") {
			promise = mailkubeMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				apiKey: data.apiKey,
				fromAddress: data.fromAddress,
				toAddresses: data.toAddresses,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				mailkubeId: notification?.mailkubeId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "gotify") {
			promise = gotifyMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				serverUrl: data.serverUrl,
				appToken: data.appToken,
				priority: data.priority,
				name: data.name,
				dockerCleanup: dockerCleanup,
				decoration: data.decoration,
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
				notificationId: notificationId || "",
				gotifyId: notification?.gotifyId || "",
			});
		} else if (data.type === "ntfy") {
			promise = ntfyMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				serverUrl: data.serverUrl,
				accessToken: data.accessToken || "",
				topic: data.topic,
				priority: data.priority,
				name: data.name,
				dockerCleanup: dockerCleanup,
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
				notificationId: notificationId || "",
				ntfyId: notification?.ntfyId || "",
			});
		} else if (data.type === "mattermost") {
			promise = mattermostMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				webhookUrl: data.webhookUrl,
				channel: data.channel || undefined,
				username: data.username || undefined,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				mattermostId: notification?.mattermostId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "lark") {
			promise = larkMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				webhookUrl: data.webhookUrl,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				larkId: notification?.larkId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "teams") {
			promise = teamsMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				webhookUrl: data.webhookUrl,
				name: data.name,
				dockerCleanup: dockerCleanup,
				notificationId: notificationId || "",
				teamsId: notification?.teamsId || "",
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
			});
		} else if (data.type === "custom") {
			const headersRecord =
				data.headers && data.headers.length > 0
					? data.headers.reduce(
							(acc, { key, value }) => {
								if (key.trim()) acc[key] = value;
								return acc;
							},
							{} as Record<string, string>,
						)
					: undefined;

			promise = customMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				endpoint: data.endpoint,
				headers: headersRecord,
				name: data.name,
				dockerCleanup: dockerCleanup,
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
				notificationId: notificationId || "",
				customId: notification?.customId || "",
			});
		} else if (data.type === "pushover") {
			if (data.priority === 2 && (data.retry == null || data.expire == null)) {
				toast.error("Retry and expire are required for emergency priority (2)");
				return;
			}
			promise = pushoverMutation.mutateAsync({
				appBuildError: appBuildError,
				appDeploy: appDeploy,
				dokployRestart: dokployRestart,
				databaseBackup: databaseBackup,
				dokployBackup: dokployBackup,
				volumeBackup: volumeBackup,
				userKey: data.userKey,
				apiToken: data.apiToken,
				priority: data.priority,
				retry: data.priority === 2 ? data.retry : undefined,
				expire: data.priority === 2 ? data.expire : undefined,
				name: data.name,
				dockerCleanup: dockerCleanup,
				serverThreshold: serverThreshold,
				projectIds: projectIds ?? null,
				notificationId: notificationId || "",
				pushoverId: notification?.pushoverId || "",
			});
		}

		if (promise) {
			await promise
				.then(async () => {
					toast.success(
						notificationId ? "Notification Updated" : "Notification Created",
					);
					form.reset({
						type: "slack",
						webhookUrl: "",
					});
					setVisible(false);
					await utils.notification.all.invalidate();
					if (notificationId) {
						await utils.notification.one.invalidate({ notificationId });
					}
				})
				.catch(() => {
					toast.error(
						notificationId
							? "Error updating a notification"
							: "Error creating a notification",
					);
				});
		}
	};

	const onTest = async () => {
		const isValid = await form.trigger();
		if (!isValid) return;

		const data = form.getValues();

		try {
			if (data.type === "slack") {
				await testSlackConnection({
					webhookUrl: data.webhookUrl,
					channel: data.channel ?? "",
				});
			} else if (data.type === "telegram") {
				await testTelegramConnection({
					botToken: data.botToken,
					chatId: data.chatId,
					messageThreadId: data.messageThreadId || "",
				});
			} else if (data.type === "discord") {
				await testDiscordConnection({
					webhookUrl: data.webhookUrl,
					decoration: data.decoration,
				});
			} else if (data.type === "email") {
				await testEmailConnection({
					smtpServer: data.smtpServer,
					smtpPort: data.smtpPort,
					username: data.username,
					password: data.password,
					fromAddress: data.fromAddress,
					toAddresses: data.toAddresses,
				});
			} else if (data.type === "resend") {
				await testResendConnection({
					apiKey: data.apiKey,
					fromAddress: data.fromAddress,
					toAddresses: data.toAddresses,
				});
			} else if (data.type === "mailkube") {
				await testMailkubeConnection({
					apiKey: data.apiKey,
					fromAddress: data.fromAddress,
					toAddresses: data.toAddresses,
				});
			} else if (data.type === "gotify") {
				await testGotifyConnection({
					serverUrl: data.serverUrl,
					appToken: data.appToken,
					priority: data.priority ?? 5,
					decoration: data.decoration,
				});
			} else if (data.type === "ntfy") {
				await testNtfyConnection({
					serverUrl: data.serverUrl,
					topic: data.topic,
					accessToken: data.accessToken || "",
					priority: data.priority ?? 3,
				});
			} else if (data.type === "mattermost") {
				await testMattermostConnection({
					webhookUrl: data.webhookUrl,
					channel: data.channel || undefined,
					username: data.username || undefined,
				});
			} else if (data.type === "lark") {
				await testLarkConnection({
					webhookUrl: data.webhookUrl,
				});
			} else if (data.type === "teams") {
				await testTeamsConnection({
					webhookUrl: data.webhookUrl,
				});
			} else if (data.type === "custom") {
				const headersRecord =
					data.headers && data.headers.length > 0
						? data.headers.reduce(
								(acc, { key, value }) => {
									if (key.trim()) acc[key] = value;
									return acc;
								},
								{} as Record<string, string>,
							)
						: undefined;
				await testCustomConnection({
					endpoint: data.endpoint,
					headers: headersRecord,
				});
			} else if (data.type === "pushover") {
				if (
					data.priority === 2 &&
					(data.retry == null || data.expire == null)
				) {
					throw new Error(
						"Retry and expire are required for emergency priority (2)",
					);
				}
				await testPushoverConnection({
					userKey: data.userKey,
					apiToken: data.apiToken,
					priority: data.priority ?? 0,
					retry: data.priority === 2 ? data.retry : undefined,
					expire: data.priority === 2 ? data.expire : undefined,
				});
			}
			toast.success("Connection Success");
		} catch (error) {
			toast.error(
				`Error testing the provider: ${error instanceof Error ? error.message : "Unknown error"}`,
			);
		}
	};

	const isTesting =
		isLoadingSlack ||
		isLoadingTelegram ||
		isLoadingDiscord ||
		isLoadingEmail ||
		isLoadingResend ||
		isLoadingMailkube ||
		isLoadingGotify ||
		isLoadingNtfy ||
		isLoadingMattermost ||
		isLoadingLark ||
		isLoadingTeams ||
		isLoadingCustom ||
		isLoadingPushover;

	const control = form.control;
	const pushoverPriority = form.watch("priority");
	const mutation = activeMutation[type as keyof typeof activeMutation];

	const toAddressList = (
		<div className="flex flex-col gap-2 sm:col-span-2">
			<FormLabel>To addresses</FormLabel>
			{fields.map((item, index) => (
				<div key={item.id} className="flex items-start gap-2">
					<FormField
						control={control}
						name={`toAddresses.${index}` as never}
						render={({ field }) => (
							<FormItem className="flex-1">
								<FormControl>
									<Input placeholder="email@example.com" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<Button
						variant="ghost"
						size="icon-sm"
						type="button"
						className="mt-1.5 text-muted-foreground hover:text-destructive"
						aria-label="Remove address"
						onClick={() => remove(index)}
					>
						<Trash2 className="size-3.5" />
					</Button>
				</div>
			))}
			{"toAddresses" in form.formState.errors && (
				<p className="text-xs text-destructive">
					{form.formState?.errors?.toAddresses?.root?.message}
				</p>
			)}
			<Button
				variant="ghost"
				size="sm"
				type="button"
				className="self-start text-muted-foreground"
				onClick={() => append("")}
			>
				<Plus className="size-3.5" />
				Add address
			</Button>
		</div>
	);

	const decorationField = (
		<FormField
			control={control}
			name="decoration"
			defaultValue={true}
			render={({ field }) => (
				<div className="overflow-hidden rounded-lg border border-border sm:col-span-2">
					<SwitchRow
						title="Decoration"
						description="Decorate the message with emojis."
						checked={!!field.value}
						onCheckedChange={field.onChange}
					/>
				</div>
			)}
		/>
	);

	const fieldsByType: Record<
		string,
		{ main: React.ReactNode; advanced?: React.ReactNode; hint?: string }
	> = {
		slack: {
			main: (
				<>
					<TextField
						control={control}
						name="channel"
						label="Channel"
						placeholder="#deployments"
					/>
					<TextField
						control={control}
						name="webhookUrl"
						label="Webhook URL"
						placeholder="https://hooks.slack.com/services/..."
						className="sm:col-span-2"
					/>
				</>
			),
		},
		telegram: {
			main: (
				<>
					<TextField
						control={control}
						name="botToken"
						label="Bot token"
						placeholder="6660491268:AAFMGmaj..."
					/>
					<TextField
						control={control}
						name="chatId"
						label="Chat ID"
						placeholder="431231869"
					/>
				</>
			),
			advanced: (
				<TextField
					control={control}
					name="messageThreadId"
					label="Message thread ID"
					placeholder="11"
					description="Send to a specific topic in a group."
				/>
			),
			hint: "Topic thread",
		},
		discord: {
			main: (
				<TextField
					control={control}
					name="webhookUrl"
					label="Webhook URL"
					placeholder="https://discord.com/api/webhooks/..."
					className="sm:col-span-2"
				/>
			),
			advanced: decorationField,
			hint: "Decoration",
		},
		email: {
			main: (
				<>
					<TextField
						control={control}
						name="smtpServer"
						label="SMTP server"
						placeholder="smtp.gmail.com"
					/>
					<FormField
						control={control}
						name="smtpPort"
						render={({ field }) => (
							<FormItem>
								<FormLabel>SMTP port</FormLabel>
								<FormControl>
									<Input
										type="number"
										placeholder="587"
										{...field}
										value={field.value || ""}
										onChange={(e) => {
											const port = toNumber(e.target.value);
											if (port === undefined || (port > 0 && port < 65536)) {
												field.onChange(port);
											}
										}}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<TextField
						control={control}
						name="username"
						label="Username"
						placeholder="username"
					/>
					<TextField
						control={control}
						name="password"
						label="Password"
						type="password"
						placeholder="************"
					/>
					<TextField
						control={control}
						name="fromAddress"
						label="From address"
						placeholder="from@example.com"
						className="sm:col-span-2"
					/>
					{toAddressList}
				</>
			),
		},
		resend: {
			main: (
				<>
					<TextField
						control={control}
						name="apiKey"
						label="API key"
						type="password"
						placeholder="re_********"
					/>
					<TextField
						control={control}
						name="fromAddress"
						label="From address"
						placeholder="from@example.com"
					/>
					{toAddressList}
				</>
			),
		},
		mailkube: {
			main: (
				<>
					<TextField
						control={control}
						name="apiKey"
						label="API key"
						type="password"
						placeholder="mk_********"
					/>
					<TextField
						control={control}
						name="fromAddress"
						label="From address"
						placeholder="from@example.com"
					/>
					{toAddressList}
				</>
			),
		},
		gotify: {
			main: (
				<>
					<TextField
						control={control}
						name="serverUrl"
						label="Server URL"
						placeholder="https://gotify.example.com"
					/>
					<TextField
						control={control}
						name="appToken"
						label="App token"
						placeholder="AzxcvbnmKjhgfdsa..."
					/>
				</>
			),
			advanced: (
				<>
					<FormField
						control={control}
						name="priority"
						defaultValue={5}
						render={({ field }) => (
							<FormItem>
								<FormLabel>Priority</FormLabel>
								<FormControl>
									<Input
										type="number"
										placeholder="5"
										min={1}
										max={10}
										{...field}
										value={field.value ?? ""}
										onChange={(e) => field.onChange(toNumber(e.target.value))}
									/>
								</FormControl>
								<FormDescription>1 to 10, default 5.</FormDescription>
								<FormMessage />
							</FormItem>
						)}
					/>
					{decorationField}
				</>
			),
			hint: "Priority, decoration",
		},
		ntfy: {
			main: (
				<>
					<TextField
						control={control}
						name="serverUrl"
						label="Server URL"
						placeholder="https://ntfy.sh"
					/>
					<TextField
						control={control}
						name="topic"
						label="Topic"
						placeholder="deployments"
					/>
				</>
			),
			advanced: (
				<>
					<TextField
						control={control}
						name="accessToken"
						label="Access token"
						placeholder="Leave blank for public topics"
					/>
					<FormField
						control={control}
						name="priority"
						defaultValue={3}
						render={({ field }) => (
							<FormItem>
								<FormLabel>Priority</FormLabel>
								<FormControl>
									<Input
										type="number"
										placeholder="3"
										min={1}
										max={5}
										{...field}
										value={field.value ?? ""}
										onChange={(e) => field.onChange(toNumber(e.target.value))}
									/>
								</FormControl>
								<FormDescription>1 to 5, default 3.</FormDescription>
								<FormMessage />
							</FormItem>
						)}
					/>
				</>
			),
			hint: "Access token, priority",
		},
		mattermost: {
			main: (
				<TextField
					control={control}
					name="webhookUrl"
					label="Webhook URL"
					placeholder="https://mattermost.example.com/hooks/..."
					className="sm:col-span-2"
				/>
			),
			advanced: (
				<>
					<TextField
						control={control}
						name="channel"
						label="Channel"
						placeholder="deployments"
					/>
					<TextField
						control={control}
						name="username"
						label="Username"
						placeholder="Dokploy"
					/>
				</>
			),
			hint: "Channel, username",
		},
		lark: {
			main: (
				<TextField
					control={control}
					name="webhookUrl"
					label="Webhook URL"
					placeholder="https://open.larksuite.com/open-apis/bot/v2/hook/..."
					className="sm:col-span-2"
				/>
			),
		},
		teams: {
			main: (
				<TextField
					control={control}
					name="webhookUrl"
					label="Webhook URL"
					placeholder="https://xxx.webhook.office.com/webhookb2/..."
					description="Incoming Webhook URL from the channel settings."
					className="sm:col-span-2"
				/>
			),
		},
		pushover: {
			main: (
				<>
					<TextField
						control={control}
						name="userKey"
						label="User key"
						placeholder="ub3de9kl2q..."
					/>
					<TextField
						control={control}
						name="apiToken"
						label="API token"
						placeholder="a3d9k2q7m4..."
					/>
				</>
			),
			advanced: (
				<>
					<FormField
						control={control}
						name="priority"
						defaultValue={0}
						render={({ field }) => (
							<FormItem className="sm:col-span-2">
								<FormLabel>Priority</FormLabel>
								<FormControl>
									<Input
										type="number"
										placeholder="0"
										min={-2}
										max={2}
										value={field.value ?? 0}
										onChange={(e) => {
											const priority = toNumber(e.target.value) ?? 0;
											if (priority >= -2 && priority <= 2) {
												field.onChange(priority);
											}
										}}
									/>
								</FormControl>
								<FormDescription>-2 to 2. 2 is emergency.</FormDescription>
								<FormMessage />
							</FormItem>
						)}
					/>
					{pushoverPriority === 2 && (
						<>
							<FormField
								control={control}
								name="retry"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Retry (seconds)</FormLabel>
										<FormControl>
											<Input
												type="number"
												placeholder="30"
												min={30}
												{...field}
												value={field.value ?? ""}
												onChange={(e) =>
													field.onChange(toNumber(e.target.value))
												}
											/>
										</FormControl>
										<FormDescription>Minimum 30.</FormDescription>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={control}
								name="expire"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Expire (seconds)</FormLabel>
										<FormControl>
											<Input
												type="number"
												placeholder="3600"
												min={1}
												max={10800}
												{...field}
												value={field.value ?? ""}
												onChange={(e) =>
													field.onChange(toNumber(e.target.value))
												}
											/>
										</FormControl>
										<FormDescription>Maximum 10800.</FormDescription>
										<FormMessage />
									</FormItem>
								)}
							/>
						</>
					)}
				</>
			),
			hint: "Priority",
		},
		custom: {
			main: (
				<TextField
					control={control}
					name="endpoint"
					label="Webhook URL"
					placeholder="https://api.example.com/webhook"
					description="Receives a POST with the event payload."
					className="sm:col-span-2"
				/>
			),
			advanced: (
				<div className="flex flex-col gap-2 sm:col-span-2">
					<FormLabel>Headers</FormLabel>
					{headerFields.map((item, index) => (
						<div key={item.id} className="flex items-center gap-2">
							<FormField
								control={control}
								name={`headers.${index}.key` as never}
								render={({ field }) => (
									<FormItem className="flex-1">
										<FormControl>
											<Input placeholder="Authorization" {...field} />
										</FormControl>
									</FormItem>
								)}
							/>
							<FormField
								control={control}
								name={`headers.${index}.value` as never}
								render={({ field }) => (
									<FormItem className="flex-[2]">
										<FormControl>
											<Input placeholder="Bearer ..." {...field} />
										</FormControl>
									</FormItem>
								)}
							/>
							<Button
								variant="ghost"
								size="icon-sm"
								type="button"
								className="text-muted-foreground hover:text-destructive"
								aria-label="Remove header"
								onClick={() => removeHeader(index)}
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					))}
					<Button
						variant="ghost"
						size="sm"
						type="button"
						className="self-start text-muted-foreground"
						onClick={() => appendHeader({ key: "", value: "" })}
					>
						<Plus className="size-3.5" />
						Add header
					</Button>
				</div>
			),
			hint: "Headers",
		},
	};
	const current = fieldsByType[type];

	return (
		<Dialog open={visible} onOpenChange={setVisible}>
			<DialogTrigger asChild>
				{notificationId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="sm">
						<Plus className="size-3.5" />
						Add notification
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{notificationId ? "Edit notification" : "Add notification"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-notification"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-5"
					>
						{!notificationId && (
							<FormField
								control={control}
								name="type"
								render={({ field }) => (
									<div className="grid grid-cols-2 gap-1 min-[480px]:grid-cols-3 sm:grid-cols-4">
										{Object.entries(notificationsMap).map(
											([key, { icon: Icon, label }]) => (
												<button
													key={key}
													type="button"
													onClick={() => field.onChange(key)}
													className={cn(
														"flex h-9 items-center gap-2 rounded-md px-2.5 text-[14px] transition-colors",
														field.value === key
															? "bg-foreground/10 font-medium text-foreground ring-1 ring-muted-foreground/30"
															: "text-muted-foreground hover:bg-foreground/5",
													)}
												>
													<Icon className="size-4 shrink-0" />
													<span className="truncate">{label}</span>
												</button>
											),
										)}
									</div>
								)}
							/>
						)}

						<div className="grid gap-4 sm:grid-cols-2">
							<TextField
								control={control}
								name="name"
								label="Name"
								placeholder="Production alerts"
								className={cn(type !== "slack" && "sm:col-span-2")}
							/>
							{current?.main}
						</div>

						{current?.advanced && (
							<Collapsible className="rounded-lg border border-border">
								<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
									<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
									Advanced
									<span className="ml-auto text-xs font-normal text-muted-foreground">
										{current.hint}
									</span>
								</CollapsibleTrigger>
								<CollapsibleContent className="grid gap-4 border-t border-border px-4 py-4 sm:grid-cols-2">
									{current.advanced}
								</CollapsibleContent>
							</Collapsible>
						)}

						<div className="flex flex-col gap-2">
							<span className="app-label">Events</span>
							<div className="divide-y divide-border rounded-lg border border-border">
								{NOTIFICATION_EVENTS.filter(
									(event) =>
										event.scope === "all" ||
										(event.scope === "cloud") === !!isCloud,
								).map((event) => (
									<FormField
										key={event.name}
										control={control}
										name={event.name}
										render={({ field }) => (
											<SwitchRow
												title={event.label}
												checked={!!field.value}
												onCheckedChange={field.onChange}
											/>
										)}
									/>
								))}
							</div>
						</div>

						<FormField
							control={control}
							name="projectIds"
							render={({ field }) => (
								<FormItem className="flex flex-col gap-2">
									<span className="app-label">Projects</span>
									<ProjectScope value={field.value} onChange={field.onChange} />
									<FormMessage />
								</FormItem>
							)}
						/>
					</form>

					{mutation?.isError && (
						<p className="app-error">{mutation.error?.message}</p>
					)}

					<DialogFooter className="gap-2">
						<Button
							variant="ghost"
							type="button"
							className="sm:mr-auto"
							isLoading={isTesting}
							onClick={onTest}
						>
							<Send />
							Send test
						</Button>
						<Button
							variant="secondary"
							type="button"
							onClick={() => setVisible(false)}
						>
							Cancel
						</Button>
						<Button
							isLoading={form.formState.isSubmitting}
							form="hook-form-notification"
							type="submit"
						>
							{!notificationId && <Plus />}
							{notificationId ? "Save" : "Add notification"}
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
