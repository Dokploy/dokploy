import { and, eq } from "drizzle-orm";
import { db } from "../../db";
import { notifications } from "../../db/schema";
import {
	escapeHtml,
	sendCustomNotification,
	sendDiscordNotification,
	sendEmailNotification,
	sendGotifyNotification,
	sendLarkNotification,
	sendMattermostNotification,
	sendNtfyNotification,
	sendPushoverNotification,
	sendResendNotification,
	sendSlackNotification,
	sendTeamsNotification,
	sendTelegramNotification,
} from "./utils";

interface ServerThresholdPayload {
	Type: "CPU" | "Memory" | "Disk";
	Resolved?: boolean;
	Value: number;
	Threshold: number;
	Message: string;
	Timestamp: string;
	ServerName: string;
}

export const getServerThresholdNotifications = (organizationId: string) =>
	db.query.notifications.findMany({
		where: and(
			eq(notifications.serverThreshold, true),
			eq(notifications.organizationId, organizationId),
		),
		with: {
			email: true,
			discord: true,
			telegram: true,
			slack: true,
			resend: true,
			gotify: true,
			ntfy: true,
			mattermost: true,
			custom: true,
			lark: true,
			pushover: true,
			teams: true,
		},
	});

export const sendServerThresholdNotifications = async (
	recipient:
		| string
		| Awaited<ReturnType<typeof getServerThresholdNotifications>>,
	payload: ServerThresholdPayload,
) => {
	const notificationList =
		typeof recipient === "string"
			? await getServerThresholdNotifications(recipient)
			: recipient;
	const date = new Date(payload.Timestamp);
	const unixDate = ~~(Number(date) / 1000);
	const typeEmoji = payload.Type === "CPU" ? "🔲" : "💾";
	const resolved = payload.Resolved ?? false;
	const typeColor = resolved ? 0x16a34a : 0xff0000;
	const icon = resolved ? "✅" : "⚠️";
	const title = `Server ${payload.Type} ${resolved ? "Recovered" : "Alert"}`;

	for (const notification of notificationList) {
		const {
			email,
			discord,
			telegram,
			slack,
			resend,
			gotify,
			ntfy,
			mattermost,
			custom,
			lark,
			pushover,
			teams,
		} = notification;

		try {
			if (email || resend) {
				const { render } = await import("@react-email/components");
				const { default: ServerThresholdEmail } = await import(
					"../../emails/emails/server-threshold"
				);
				const template = await render(
					ServerThresholdEmail({
						serverName: payload.ServerName,
						type: payload.Type,
						resolved,
						value: payload.Value.toFixed(2),
						threshold: payload.Threshold.toFixed(2),
						message: payload.Message,
						date: date.toLocaleString(),
					}),
				);

				if (email) {
					await sendEmailNotification(
						email,
						`${title} for ${payload.ServerName}`,
						template,
					);
				}

				if (resend) {
					await sendResendNotification(
						resend,
						`${title} for ${payload.ServerName}`,
						template,
					);
				}
			}

			if (gotify) {
				const decorate = (decoration: string, text: string) =>
					`${gotify.decoration ? decoration : ""} ${text}\n`;

				await sendGotifyNotification(
					gotify,
					decorate(icon, title),
					`${decorate("🏷️", `Server: ${payload.ServerName}`)}` +
						`${decorate("📊", `Current Value: ${payload.Value.toFixed(2)}%`)}` +
						`${decorate(icon, `Threshold: ${payload.Threshold.toFixed(2)}%`)}` +
						`${decorate("📜", `Message: ${payload.Message}`)}` +
						`${decorate("🕒", `Date: ${date.toLocaleString()}`)}`,
				);
			}

			if (ntfy) {
				await sendNtfyNotification(
					ntfy,
					title,
					resolved ? "white_check_mark" : "warning",
					"",
					`🏷️Server: ${payload.ServerName}\n` +
						`📊Current Value: ${payload.Value.toFixed(2)}%\n` +
						`${icon}Threshold: ${payload.Threshold.toFixed(2)}%\n` +
						`📜Message: ${payload.Message}\n` +
						`🕒Date: ${date.toLocaleString()}`,
				);
			}

			if (discord) {
				const decorate = (decoration: string, text: string) =>
					`${discord.decoration ? decoration : ""} ${text}`.trim();

				await sendDiscordNotification(discord, {
					title: decorate(">", `\`${icon}\` ${title}`),
					color: typeColor,
					fields: [
						{
							name: decorate("`🏷️`", "Server Name"),
							value: payload.ServerName,
							inline: true,
						},
						{
							name: decorate("`📅`", "Date"),
							value: `<t:${unixDate}:D>`,
							inline: true,
						},
						{
							name: decorate("`⌚`", "Time"),
							value: `<t:${unixDate}:t>`,
							inline: true,
						},
						{
							name: decorate(typeEmoji, "Type"),
							value: payload.Type,
							inline: true,
						},
						{
							name: decorate("📊", "Current Value"),
							value: `${payload.Value.toFixed(2)}%`,
							inline: true,
						},
						{
							name: decorate(icon, "Threshold"),
							value: `${payload.Threshold.toFixed(2)}%`,
							inline: true,
						},
						{
							name: decorate("`📜`", "Message"),
							value: `\`\`\`${payload.Message}\`\`\``,
						},
					],
					timestamp: date.toISOString(),
					footer: {
						text: "Dokploy Server Monitoring",
					},
				});
			}

			if (telegram) {
				await sendTelegramNotification(
					telegram,
					`
				<b>${icon} ${title}</b>
                <b>Server Name:</b> ${escapeHtml(payload.ServerName)}
				<b>Type:</b> ${payload.Type}
				<b>Current Value:</b> ${payload.Value.toFixed(2)}%
				<b>Threshold:</b> ${payload.Threshold.toFixed(2)}%
				<b>Message:</b> ${escapeHtml(payload.Message)}
				<b>Time:</b> ${date.toLocaleString()}
			`,
				);
			}

			if (slack) {
				const { channel } = slack;
				await sendSlackNotification(slack, {
					channel: channel,
					attachments: [
						{
							color: resolved ? "#16A34A" : "#FF0000",
							pretext: `${resolved ? ":white_check_mark:" : ":warning:"} *${title}*`,
							fields: [
								{
									title: "Server Name",
									value: payload.ServerName,
									short: true,
								},
								{
									title: "Type",
									value: payload.Type,
									short: true,
								},
								{
									title: "Current Value",
									value: `${payload.Value.toFixed(2)}%`,
									short: true,
								},
								{
									title: "Threshold",
									value: `${payload.Threshold.toFixed(2)}%`,
									short: true,
								},
								{
									title: "Message",
									value: payload.Message,
								},
								{
									title: "Time",
									value: date.toLocaleString(),
									short: true,
								},
							],
						},
					],
				});
			}

			if (mattermost) {
				await sendMattermostNotification(mattermost, {
					text: `**${icon} ${title}**\n\n**Server Name:** ${payload.ServerName}\n**Type:** ${payload.Type}\n**Current Value:** ${payload.Value.toFixed(2)}%\n**Threshold:** ${payload.Threshold.toFixed(2)}%\n**Message:** ${payload.Message}\n**Time:** ${date.toLocaleString()}`,
					channel: mattermost.channel,
					username: mattermost.username || "Dokploy",
				});
			}

			if (custom) {
				await sendCustomNotification(custom, {
					title,
					message: payload.Message,
					serverName: payload.ServerName,
					type: payload.Type,
					currentValue: payload.Value,
					threshold: payload.Threshold,
					timestamp: date.toISOString(),
					date: date.toLocaleString(),
					status: resolved ? "resolved" : "alert",
					alertType: "server-threshold",
				});
			}

			if (lark) {
				await sendLarkNotification(lark, {
					msg_type: "interactive",
					card: {
						schema: "2.0",
						config: {
							update_multi: true,
							style: {
								text_size: {
									normal_v2: {
										default: "normal",
										pc: "normal",
										mobile: "heading",
									},
								},
							},
						},
						header: {
							title: {
								tag: "plain_text",
								content: `${icon} ${title}`,
							},
							subtitle: {
								tag: "plain_text",
								content: "",
							},
							template: resolved ? "green" : "red",
							padding: "12px 12px 12px 12px",
						},
						body: {
							direction: "vertical",
							padding: "12px 12px 12px 12px",
							elements: [
								{
									tag: "column_set",
									columns: [
										{
											tag: "column",
											width: "weighted",
											elements: [
												{
													tag: "markdown",
													content: `**Server Name:**\n${payload.ServerName}`,
													text_align: "left",
													text_size: "normal_v2",
												},
												{
													tag: "markdown",
													content: `**Current Value:**\n${payload.Value.toFixed(2)}%`,
													text_align: "left",
													text_size: "normal_v2",
												},
												{
													tag: "markdown",
													content: `**Message:**\n${payload.Message}`,
													text_align: "left",
													text_size: "normal_v2",
												},
											],
											vertical_align: "top",
											weight: 1,
										},
										{
											tag: "column",
											width: "weighted",
											elements: [
												{
													tag: "markdown",
													content: `**Type:**\n${payload.Type === "CPU" ? "🔲" : "💾"} ${payload.Type}`,
													text_align: "left",
													text_size: "normal_v2",
												},
												{
													tag: "markdown",
													content: `**Threshold:**\n${payload.Threshold.toFixed(2)}%`,
													text_align: "left",
													text_size: "normal_v2",
												},
												{
													tag: "markdown",
													content: `**Time:**\n${date.toLocaleString()}`,
													text_align: "left",
													text_size: "normal_v2",
												},
											],
											vertical_align: "top",
											weight: 1,
										},
									],
								},
							],
						},
					},
				});
			}

			if (pushover) {
				await sendPushoverNotification(
					pushover,
					title,
					`Server: ${payload.ServerName}\nType: ${payload.Type}\nCurrent: ${payload.Value.toFixed(2)}%\nThreshold: ${payload.Threshold.toFixed(2)}%\nMessage: ${payload.Message}\nTime: ${date.toLocaleString()}`,
				);
			}

			if (teams) {
				await sendTeamsNotification(teams, {
					title: `${icon} ${title}`,
					facts: [
						{ name: "Server Name", value: payload.ServerName },
						{ name: "Type", value: payload.Type },
						{
							name: "Current Value",
							value: `${payload.Value.toFixed(2)}%`,
						},
						{
							name: "Threshold",
							value: `${payload.Threshold.toFixed(2)}%`,
						},
						{ name: "Time", value: date.toLocaleString() },
						{ name: "Message", value: payload.Message },
					],
				});
			}
		} catch (error) {
			console.log(error);
		}
	}
};
