import { db } from "@dokploy/server/db";
import { notifications } from "@dokploy/server/db/schema";
import { and, eq } from "drizzle-orm";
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

interface AvailabilityEvent {
	organizationId: string;
	projectName: string;
	applicationName: string;
	appName: string;
	runningReplicas: number;
	desiredReplicas: number;
	error: string | null;
	checkedAt: Date;
	event: "down" | "recovered";
}

export async function sendApplicationAvailabilityNotifications(
	event: AvailabilityEvent,
) {
	const destinations = await db.query.notifications.findMany({
		where: and(
			eq(notifications.appAvailability, true),
			eq(notifications.organizationId, event.organizationId),
		),
		with: {
			custom: true,
			discord: true,
			email: true,
			gotify: true,
			lark: true,
			mattermost: true,
			ntfy: true,
			pushover: true,
			resend: true,
			slack: true,
			teams: true,
			telegram: true,
		},
	});

	const isDown = event.event === "down";
	const title = isDown
		? "Dokploy application down"
		: "Dokploy application recovered";
	const facts = [
		{ name: "Project", value: event.projectName },
		{ name: "Application", value: event.applicationName },
		{ name: "Swarm service", value: event.appName },
		{
			name: "Replicas",
			value: `${String(event.runningReplicas)}/${String(event.desiredReplicas)}`,
		},
		{ name: "Observed at", value: event.checkedAt.toISOString() },
		...(event.error ? [{ name: "Swarm error", value: event.error }] : []),
	];
	const message = facts
		.map(({ name, value }) => `${name}: ${value}`)
		.join("\n");

	for (const destination of destinations) {
		const {
			custom,
			discord,
			email,
			gotify,
			lark,
			mattermost,
			ntfy,
			pushover,
			resend,
			slack,
			teams,
			telegram,
		} = destination;
		try {
			if (custom)
				await sendCustomNotification(custom, {
					title,
					message,
					type: "application-availability",
					status: event.event,
					appName: event.appName,
					runningReplicas: event.runningReplicas,
					desiredReplicas: event.desiredReplicas,
					error: event.error,
					timestamp: event.checkedAt.toISOString(),
				});
			if (discord)
				await sendDiscordNotification(discord, {
					title,
					color: isDown ? 0xed4245 : 0x57f287,
					fields: facts,
				});
			if (email)
				await sendEmailNotification(
					email,
					title,
					`<pre>${escapeHtml(message)}</pre>`,
				);
			if (gotify) await sendGotifyNotification(gotify, title, message);
			if (lark)
				await sendLarkNotification(lark, {
					msg_type: "text",
					content: { text: `${title}\n${message}` },
				});
			if (mattermost)
				await sendMattermostNotification(mattermost, {
					channel: mattermost.channel,
					text: `${title}\n${message}`,
				});
			if (ntfy)
				await sendNtfyNotification(
					ntfy,
					title,
					isDown ? "warning" : "white_check_mark",
					"",
					message,
				);
			if (pushover)
				await sendPushoverNotification(pushover, title, message.slice(0, 1000));
			if (resend)
				await sendResendNotification(
					resend,
					title,
					`<pre>${escapeHtml(message)}</pre>`,
				);
			if (slack)
				await sendSlackNotification(slack, {
					channel: slack.channel,
					text: title,
					blocks: [
						{
							type: "section",
							text: {
								type: "plain_text",
								text: `${title}\n${message}`.slice(0, 3000),
							},
						},
					],
				});
			if (teams) await sendTeamsNotification(teams, { title, facts });
			if (telegram)
				await sendTelegramNotification(
					telegram,
					escapeHtml(`${title}\n${message}`.slice(0, 1500)),
				);
		} catch {
			console.error(
				"Could not deliver an application availability notification via",
				destination.notificationType,
			);
		}
	}
}
