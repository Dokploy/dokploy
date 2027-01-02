import {
	Body,
	Button,
	Column,
	Container,
	Head,
	Heading,
	Html,
	Img,
	Link,
	Preview,
	Row,
	Section,
	Tailwind,
	Text,
} from "@react-email/components";
import type { ReactNode } from "react";
import { emailTailwindConfig } from "./tailwind-config";

const LOGO_URL =
	"https://raw.githubusercontent.com/Dokploy/dokploy/refs/heads/canary/apps/dokploy/logo.png";

export const EmailLayout = ({
	preview,
	children,
	footer,
}: {
	preview: string;
	children: ReactNode;
	footer?: ReactNode;
}) => (
	<Html>
		<Head />
		<Preview>{preview}</Preview>
		<Tailwind config={emailTailwindConfig}>
			<Body className="bg-white my-auto mx-auto font-sans">
				<Container className="my-[40px] mx-auto max-w-[520px] px-[12px]">
					<Section className="mb-[20px]">
						<Img src={LOGO_URL} width="56" height="28" alt="Dokploy" />
					</Section>
					<Section className="bg-white border border-solid border-[#e4e4e7] rounded-xl px-[32px] py-[32px]">
						{children}
					</Section>
					<Section className="px-[4px] pt-[20px]">
						{footer && (
							<Text className="text-[#a1a1aa] text-[12px] leading-[18px] m-0 mb-[8px]">
								{footer}
							</Text>
						)}
						<Text className="text-[#a1a1aa] text-[12px] leading-[18px] m-0">
							<Link href="https://dokploy.com" className="text-[#71717a]">
								Dokploy
							</Link>{" "}
							·{" "}
							<Link href="https://docs.dokploy.com" className="text-[#71717a]">
								Docs
							</Link>{" "}
							·{" "}
							<Link
								href="https://discord.gg/2tBnJ3jDJc"
								className="text-[#71717a]"
							>
								Discord
							</Link>
						</Text>
					</Section>
				</Container>
			</Body>
		</Tailwind>
	</Html>
);

export const EmailHeading = ({ children }: { children: ReactNode }) => (
	<Heading className="text-[#09090b] text-[20px] leading-[28px] font-semibold m-0 mb-[8px]">
		{children}
	</Heading>
);

export const EmailText = ({ children }: { children: ReactNode }) => (
	<Text className="text-[#52525b] text-[14px] leading-[22px] m-0 mb-[20px]">
		{children}
	</Text>
);

export const EmailLabel = ({ children }: { children: ReactNode }) => (
	<Text className="text-[#09090b] text-[13px] leading-[20px] font-semibold m-0 mb-[8px]">
		{children}
	</Text>
);

export const EmailButton = ({
	href,
	children,
}: {
	href: string;
	children: ReactNode;
}) => (
	<Section className="mb-[20px]">
		<Button
			href={href}
			className="bg-[#09090b] rounded-lg text-white text-[14px] font-medium no-underline text-center px-[20px] py-[10px]"
		>
			{children}
		</Button>
	</Section>
);

export const EmailLinkFallback = ({ href }: { href: string }) => (
	<Text className="text-[#a1a1aa] text-[12px] leading-[18px] m-0 break-all">
		Or open this link:{" "}
		<Link href={href} className="text-[#71717a] underline">
			{href}
		</Link>
	</Text>
);

export const EmailDetails = ({
	rows,
}: {
	rows: { label: string; value: ReactNode }[];
}) => (
	<Section className="border border-solid border-[#e4e4e7] rounded-lg px-[16px] py-[4px] mb-[20px]">
		{rows.map((row, index) => (
			<Row
				key={row.label}
				className={
					index < rows.length - 1
						? "border-0 border-b border-solid border-[#f4f4f5]"
						: undefined
				}
			>
				<Column className="py-[10px] align-top w-[40%]">
					<Text className="text-[#71717a] text-[13px] leading-[20px] m-0">
						{row.label}
					</Text>
				</Column>
				<Column className="py-[10px] align-top text-right">
					<Text className="text-[#09090b] text-[13px] leading-[20px] font-medium m-0 break-all">
						{row.value}
					</Text>
				</Column>
			</Row>
		))}
	</Section>
);

const TONES = {
	success: { box: "bg-[#f0fdf4] border-[#bbf7d0]", text: "text-[#166534]" },
	error: { box: "bg-[#fef2f2] border-[#fecaca]", text: "text-[#991b1b]" },
	warning: { box: "bg-[#fffbeb] border-[#fde68a]", text: "text-[#92400e]" },
	neutral: { box: "bg-[#fafafa] border-[#e4e4e7]", text: "text-[#3f3f46]" },
};

export type EmailTone = keyof typeof TONES;

export const EmailCallout = ({
	tone = "neutral",
	title,
	children,
}: {
	tone?: EmailTone;
	title?: ReactNode;
	children: ReactNode;
}) => (
	<Section
		className={`${TONES[tone].box} border border-solid rounded-lg px-[16px] py-[12px] mb-[20px]`}
	>
		{title && (
			<Text
				className={`${TONES[tone].text} text-[13px] leading-[20px] font-semibold m-0 mb-[4px]`}
			>
				{title}
			</Text>
		)}
		<Text className={`${TONES[tone].text} text-[13px] leading-[20px] m-0`}>
			{children}
		</Text>
	</Section>
);

export const EmailCode = ({ children }: { children: ReactNode }) => (
	<Section className="bg-[#fafafa] border border-solid border-[#e4e4e7] rounded-lg px-[16px] py-[12px] mb-[20px]">
		<Text className="text-[#3f3f46] text-[12px] leading-[18px] font-mono m-0 whitespace-pre-wrap break-all">
			{children}
		</Text>
	</Section>
);

export const EmailStatus = ({
	tone,
	children,
}: {
	tone: EmailTone;
	children: ReactNode;
}) => (
	<Text
		className={`${TONES[tone].text} text-[12px] leading-[16px] font-semibold uppercase tracking-[0.04em] m-0 mb-[8px]`}
	>
		{children}
	</Text>
);
