"use client";
import { Link } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import {
	Bot,
	Check,
	Copy,
	Loader2,
	RotateCcw,
	Settings,
	X,
} from "lucide-react";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import { Button } from "~/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import type { LogLine } from "./utils";

interface Props {
	logs: LogLine[];
	context: "build" | "runtime";
}

const MAX_LOG_LINES = 200;

export function AnalyzeLogs({ logs, context }: Props) {
	const [open, setOpen] = useState(false);
	const [aiId, setAiId] = useState<string>("");
	const [copied, setCopied] = useState(false);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: providers } = api.ai.getEnabledProviders.useQuery(undefined, {
		enabled: open,
	});
	const { mutate, isPending, data, reset, error } =
		api.ai.analyzeLogs.useMutation();

	if (!permissions?.ai.read) return null;

	const handleAnalyze = () => {
		if (!aiId || isPending || logs.length === 0) return;

		const logsText = logs
			.slice(-MAX_LOG_LINES)
			.map((l) => l.message)
			.join("\n");

		mutate({ aiId, logs: logsText, context });
	};

	const handleCopy = () => {
		if (!data?.analysis) return;
		const success = copy(data.analysis);
		if (success) {
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		}
	};

	return (
		<Popover
			modal
			open={open}
			onOpenChange={(isOpen) => {
				setOpen(isOpen);
				if (!isOpen) {
					reset();
					setAiId("");
				}
			}}
		>
			<PopoverTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					disabled={logs.length === 0}
					title="Analyze logs with AI"
					aria-label="Analyze logs with AI"
				>
					<Bot className="size-3.5" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				onInteractOutside={(event) => {
					if (isPending) event.preventDefault();
				}}
				className="w-[calc(100vw-2rem)] p-0 sm:w-[550px]"
				align="end"
			>
				<div className="flex items-center justify-between border-b px-4 py-3">
					<div className="flex items-center gap-2">
						<Bot className="h-4 w-4" />
						<span className="text-sm font-medium">Log Analysis</span>
					</div>
					<Button
						variant="ghost"
						size="icon"
						className="h-6 w-6"
						aria-label="Close analysis"
						onClick={() => {
							setOpen(false);
							reset();
							setAiId("");
						}}
					>
						<X className="h-3.5 w-3.5" />
					</Button>
				</div>
				<div className="p-4 space-y-3">
					{!data?.analysis ? (
						providers && providers.length === 0 ? (
							<div className="flex flex-col items-center gap-3 py-2 text-center">
								<p className="text-sm text-muted-foreground">
									No AI providers configured. Set up a provider to start
									analyzing logs.
								</p>
								<Button size="sm" variant="outline" asChild>
									<Link to="/settings/$section" params={{ section: "ai" }}>
										<Settings className="mr-2 h-3.5 w-3.5" />
										Configure AI Provider
									</Link>
								</Button>
							</div>
						) : (
							<>
								<Select
									value={aiId}
									onValueChange={setAiId}
									disabled={isPending}
								>
									<SelectTrigger className="h-9 text-sm">
										<SelectValue placeholder="Select AI provider..." />
									</SelectTrigger>
									<SelectContent>
										{providers?.map((p) => (
											<SelectItem key={p.aiId} value={p.aiId}>
												{p.name} ({p.model})
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								{error && (
									<p
										role="alert"
										className="text-sm text-destructive wrap-break-word"
									>
										Analysis failed: {error.message}
									</p>
								)}
								<Button
									type="button"
									size="sm"
									className="w-full"
									disabled={!aiId || logs.length === 0}
									aria-disabled={isPending}
									onClick={handleAnalyze}
								>
									{isPending ? (
										<>
											<Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
											Analyzing...
										</>
									) : (
										<>
											<Bot className="mr-2 h-3.5 w-3.5" />
											Analyze{" "}
											{logs.length > MAX_LOG_LINES
												? `last ${MAX_LOG_LINES}`
												: logs.length}{" "}
											lines
										</>
									)}
								</Button>
							</>
						)
					) : (
						<>
							<div className="max-h-[400px] overflow-y-auto">
								<div className="prose prose-sm dark:prose-invert max-w-none text-sm wrap-break-word">
									<ReactMarkdown>{data.analysis}</ReactMarkdown>
								</div>
							</div>
							<div className="flex gap-2">
								<Button
									size="sm"
									variant="outline"
									className="flex-1"
									onClick={() => {
										reset();
										handleAnalyze();
									}}
									disabled={isPending}
								>
									{isPending ? (
										<Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
									) : (
										<RotateCcw className="mr-2 h-3.5 w-3.5" />
									)}
									Re-analyze
								</Button>
								<Button
									size="sm"
									variant="outline"
									onClick={handleCopy}
									title="Copy analysis to clipboard"
								>
									{copied ? (
										<Check className="h-3.5 w-3.5" />
									) : (
										<Copy className="h-3.5 w-3.5" />
									)}
								</Button>
								<Button
									size="sm"
									variant="ghost"
									onClick={() => {
										reset();
										setAiId("");
									}}
									title="Change provider"
								>
									<X className="h-3.5 w-3.5" />
								</Button>
							</div>
						</>
					)}
				</div>
			</PopoverContent>
		</Popover>
	);
}
