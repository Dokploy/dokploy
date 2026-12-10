import { db } from "@dokploy/server/db";
import { notifications } from "@dokploy/server/db/schema";
import { format } from "date-fns";
import { and, eq, inArray } from "drizzle-orm";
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

export const sendDockerCleanupNotifications = async ({
	organizationId,
	message = "Docker cleanup for dokploy",
	failedCommands = [],
}: {
	organizationId: string;
	message?: string;
	failedCommands?: string[];
}) => {
	const type = failedCommands.length > 0 ? "error" : "success";
	const errorMessage = `Failed to prune: ${failedCommands.join(", ")}`;
	const title = type === "error" ? "Docker Cleanup Failed" : "Docker Cleanup";
	const date = new Date();
	const unixDate = ~~(Number(date) / 1000);
	const notificationList = await db.query.notifications.findMany({
		where: and(
			eq(notifications.dockerCleanup, true),
			inArray(notifications.dockerCleanupOn, ["both", type]),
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

	for (const notification of notificationList) {
		const {
			email,
			resend,
			discord,
			telegram,
			slack,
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
				const { default: DockerCleanupEmail } = await import(
					"@dokploy/server/emails/emails/docker-cleanup"
				);
				const template = await render(
					DockerCleanupEmail({
						message,
						type,
						errorMessage,
						date: date.toLocaleString(),
					}),
				).catch();

				if (email) {
					await sendEmailNotification(
						email,
						"Docker cleanup for dokploy",
						template,
					);
				}

				if (resend) {
					await sendResendNotification(
						resend,
						"Docker cleanup for dokploy",
						template,
					);
				}
			}

			if (discord) {
				const decorate = (decoration: string, text: string) =>
					`${discord.decoration ? decoration : ""} ${text}`.trim();

				await sendDiscordNotification(discord, {
					title:
						type === "success"
							? decorate(">", "`✅` Docker Cleanup")
							: decorate(">", "`❌` Docker Cleanup Failed"),
					color: type === "success" ? 0x57f287 : 0xed4245,
					fields: [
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
							name: decorate("`❓`", "Type"),
							value: type === "success" ? "Successful" : "Failed",
							inline: true,
						},
						{
							name: decorate("`📜`", "Message"),
							value: `\`\`\`${message}\`\`\``,
						},
						...(type === "error"
							? [
									{
										name: decorate("`⚠️`", "Error Message"),
										value: `\`\`\`${errorMessage}\`\`\``,
									},
								]
							: []),
					],
					timestamp: date.toISOString(),
					footer: {
						text: "Dokploy Docker Cleanup Notification",
					},
				});
			}

			if (gotify) {
				const decorate = (decoration: string, text: string) =>
					`${gotify.decoration ? decoration : ""} ${text}\n`;
				await sendGotifyNotification(
					gotify,
					decorate(type === "success" ? "✅" : "❌", title),
					`${decorate("🕒", `Date: ${date.toLocaleString()}`)}` +
						`${decorate("📜", `Message:\n${message}`)}` +
						`${type === "error" ? decorate("❌", `Error:\n${errorMessage}`) : ""}`,
				);
			}

			if (ntfy) {
				await sendNtfyNotification(
					ntfy,
					title,
					type === "success" ? "white_check_mark" : "x",
					"",
					`🕒Date: ${date.toLocaleString()}\n` +
						`📜Message:\n${message}` +
						`${type === "error" ? `\n❌Error:\n${errorMessage}` : ""}`,
				);
			}

			if (telegram) {
				await sendTelegramNotification(
					telegram,
					`<b>${type === "success" ? "✅" : "❌"} ${title}</b>\n\n<b>Message:</b> ${escapeHtml(message)}\n<b>Date:</b> ${format(date, "PP")}\n<b>Time:</b> ${format(date, "pp")}${type === "error" ? `\n<b>Error:</b> ${escapeHtml(errorMessage)}` : ""}`,
				);
			}

			if (slack) {
				const { channel } = slack;
				await sendSlackNotification(slack, {
					channel: channel,
					attachments: [
						{
							color: type === "success" ? "#00FF00" : "#FF0000",
							pretext:
								type === "success"
									? ":white_check_mark: *Docker Cleanup*"
									: ":x: *Docker Cleanup Failed*",
							fields: [
								{
									title: "Message",
									value: message,
								},
								...(type === "error"
									? [{ title: "Error Message", value: errorMessage }]
									: []),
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
					text: `**${type === "success" ? "✅" : "❌"} ${title}**\n\n**Message:** ${message}\n**Date:** ${format(date, "PP")}\n**Time:** ${format(date, "pp")}${type === "error" ? `\n**Error:** ${errorMessage}` : ""}`,
					channel: mattermost.channel,
					username: mattermost.username || "Dokploy",
				});
			}

			if (custom) {
				await sendCustomNotification(custom, {
					title,
					message:
						type === "success"
							? "Docker cleanup completed successfully"
							: "Docker cleanup failed",
					cleanupMessage: message,
					...(type === "error" ? { errorMessage } : {}),
					timestamp: date.toISOString(),
					date: date.toLocaleString(),
					status: type,
					type: "docker-cleanup",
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
								content: `${type === "success" ? "✅" : "❌"} ${title}`,
							},
							subtitle: {
								tag: "plain_text",
								content: "",
							},
							template: type === "success" ? "green" : "red",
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
													content: `**Status:**\n${type === "success" ? "Successful" : "Failed"}`,
													text_align: "left",
													text_size: "normal_v2",
												},
												{
													tag: "markdown",
													content: `**Cleanup Details:**\n${message}${type === "error" ? `\n\n**Error:**\n${errorMessage}` : ""}`,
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
													content: `**Date:**\n${format(date, "PP pp")}`,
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
					`Date: ${date.toLocaleString()}\nMessage: ${message}${type === "error" ? `\nError: ${errorMessage}` : ""}`,
				);
			}

			if (teams) {
				await sendTeamsNotification(teams, {
					title: `${type === "success" ? "✅" : "❌"} ${title}`,
					facts: [
						{ name: "Date", value: format(date, "PP pp") },
						{ name: "Message", value: message },
						...(type === "error"
							? [{ name: "Error Message", value: errorMessage }]
							: []),
					],
				});
			}
		} catch (error) {
			console.log(error);
		}
	}
};
