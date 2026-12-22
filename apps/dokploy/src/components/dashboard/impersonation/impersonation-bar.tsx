"use client";

import copy from "copy-to-clipboard";
import { format } from "date-fns";
import {
	Building2,
	Calendar,
	CheckIcon,
	ChevronsUpDown,
	Copy,
	CreditCard,
	Fingerprint,
	Key,
	Server,
	Shield,
	UserIcon,
	XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Logo } from "~/components/shared/logo";
import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { authClient } from "~/lib/auth-client";
import { withSensitiveVerification } from "~/lib/sensitive-action";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";
import { DeleteAccountByEmail } from "./delete-account-by-email";

type User = typeof authClient.$Infer.Session.user;

export const ImpersonationBar = () => {
	const { config: whitelabeling } = useWhitelabeling();
	const [users, setUsers] = useState<User[]>([]);
	const [selectedUser, setSelectedUser] = useState<User | null>(null);
	const [isImpersonating, setIsImpersonating] = useState(false);
	const [open, setOpen] = useState(false);
	const [isLoading, setIsLoading] = useState(false);
	const [showBar, setShowBar] = useState(false);
	const { data } = api.user.get.useQuery();

	const fetchUsers = async (search?: string) => {
		try {
			const session = await authClient.getSession();
			if (session?.data?.session?.impersonatedBy) {
				return;
			}
			setIsLoading(true);
			const response = await authClient.admin.listUsers({
				query: {
					limit: 30,
					...(search && {
						searchField: "email",
						searchOperator: "contains",
						searchValue: search,
					}),
				},
			});

			const filteredUsers = response.data?.users.filter(
				// @ts-expect-error
				(user) => user.allowImpersonation && data?.user?.email !== user.email,
			);

			if (!response.error) {
				// @ts-expect-error
				setUsers(filteredUsers || []);
			}
		} catch (error) {
			console.error("Error fetching users:", error);
			toast.error("Error loading users");
		} finally {
			setIsLoading(false);
		}
	};

	const handleImpersonate = async () => {
		if (!selectedUser) return;

		try {
			const { error } = await withSensitiveVerification(() =>
				authClient.admin.impersonateUser({ userId: selectedUser.id }),
			);
			if (error) {
				toast.error(error.message || "Failed to impersonate user");
				return;
			}
			setIsImpersonating(true);
			setOpen(false);

			toast.success("Successfully impersonating user", {
				description: `You are now viewing as ${`${selectedUser.name} ${selectedUser.lastName}`.trim() || selectedUser.email}`,
			});
			window.location.assign("/projects");
		} catch (error) {
			console.error("Error impersonating user:", error);
			toast.error("Error impersonating user");
		}
	};

	const handleStopImpersonating = async () => {
		try {
			await authClient.admin.stopImpersonating();
			setIsImpersonating(false);
			setSelectedUser(null);
			setShowBar(false);
			toast.success("Stopped impersonating user");
			window.location.assign("/projects");
		} catch (error) {
			console.error("Error stopping impersonation:", error);
			toast.error("Error stopping impersonation");
		}
	};

	useEffect(() => {
		const checkImpersonation = async () => {
			try {
				const session = await authClient.getSession();
				if (session?.data?.session?.impersonatedBy) {
					setIsImpersonating(true);
					setShowBar(true);
					// setSelectedUser(data);
				}
			} catch (error) {
				console.error("Error checking impersonation status:", error);
			}
		};

		checkImpersonation();
		fetchUsers();
	}, []);

	const fullName = (first?: string | null, last?: string | null) =>
		`${first ?? ""} ${last ?? ""}`.trim();
	const currentName =
		fullName(data?.user?.firstName, data?.user?.lastName) || data?.user?.email;

	return (
		<div className="fixed bottom-4 left-4 z-50 flex flex-col items-start gap-2">
			{showBar && (
				<div className="w-[400px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[0_24px_60px_-20px_rgba(0,0,0,0.5)]">
					<div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
						<Logo
							className="size-5"
							logoUrl={whitelabeling?.logoUrl || undefined}
							logoLightUrl={whitelabeling?.logoLightUrl || undefined}
						/>
						<span className="text-sm font-semibold">
							{isImpersonating ? "Impersonating" : "Support access"}
						</span>
						{isImpersonating && (
							<span className="size-1.5 animate-pulse rounded-full bg-amber-500" />
						)}
						<span className="flex-1" />
						<Button
							variant="ghost"
							size="icon-xs"
							aria-label="Close"
							onClick={() => setShowBar(false)}
						>
							<XIcon />
						</Button>
					</div>

					{!isImpersonating ? (
						<div className="flex flex-col gap-3 p-4">
							<Popover open={open} onOpenChange={setOpen}>
								<PopoverTrigger asChild>
									<Button
										variant="outline"
										aria-expanded={open}
										className="h-auto min-h-11 w-full justify-start gap-2.5 px-3 py-2"
									>
										{selectedUser ? (
											<>
												<Initials
													name={
														fullName(
															selectedUser.name,
															selectedUser.lastName,
														) || selectedUser.email
													}
												/>
												<span className="flex min-w-0 flex-1 flex-col items-start">
													<span className="truncate text-sm font-medium">
														{fullName(
															selectedUser.name,
															selectedUser.lastName,
														) || selectedUser.email}
													</span>
													<span className="truncate text-xs font-normal text-muted-foreground">
														{selectedUser.email}
													</span>
												</span>
											</>
										) : (
											<>
												<UserIcon className="size-4 text-muted-foreground" />
												<span className="flex-1 text-left font-normal text-muted-foreground">
													Select a user…
												</span>
											</>
										)}
										<ChevronsUpDown className="size-3.5 flex-none text-muted-foreground" />
									</Button>
								</PopoverTrigger>
								<PopoverContent
									className="w-[var(--radix-popover-trigger-width)] p-0"
									align="start"
								>
									{/* Users are searched on the server, so cmdk must not filter them again. */}
									<Command shouldFilter={false}>
										<CommandInput
											placeholder="Search by email…"
											onValueChange={(search) => fetchUsers(search)}
										/>
										<CommandList>
											{isLoading ? (
												<div className="py-6 text-center text-sm text-muted-foreground">
													Loading users…
												</div>
											) : (
												<>
													<CommandEmpty>No users found.</CommandEmpty>
													{users.length > 0 && (
														<CommandGroup heading="Users">
															{users.map((user) => {
																const name =
																	fullName(user.name, user.lastName) ||
																	user.email;
																return (
																	<CommandItem
																		key={user.id}
																		value={user.id}
																		onSelect={() => {
																			setSelectedUser(user);
																			setOpen(false);
																		}}
																		className="gap-2.5"
																	>
																		<Initials name={name} />
																		<span className="flex min-w-0 flex-1 flex-col">
																			<span className="truncate text-sm font-medium">
																				{name}
																			</span>
																			<span className="truncate text-xs text-muted-foreground">
																				{user.email} · {user.role}
																			</span>
																		</span>
																		{selectedUser?.id === user.id && (
																			<CheckIcon className="size-3.5" />
																		)}
																	</CommandItem>
																);
															})}
														</CommandGroup>
													)}
												</>
											)}
										</CommandList>
									</Command>
								</PopoverContent>
							</Popover>
							<p className="text-xs text-muted-foreground">
								Only users who turned on “Allow impersonation” are listed.
							</p>
							<div className="flex items-center gap-2">
								<Button
									onClick={handleImpersonate}
									disabled={!selectedUser}
									className="flex-1"
								>
									<Shield className="size-4" />
									Impersonate
								</Button>
								<DeleteAccountByEmail />
							</div>
						</div>
					) : (
						<div className="flex flex-col gap-4 p-4">
							<div className="flex items-center gap-3">
								<Avatar className="size-10">
									<AvatarImage
										className="object-cover"
										src={data?.user?.image || ""}
										alt={currentName || ""}
									/>
									<AvatarFallback>
										{`${data?.user?.firstName?.[0] || ""}${data?.user?.lastName?.[0] || ""}`.toUpperCase() ||
											"U"}
									</AvatarFallback>
								</Avatar>
								<div className="flex min-w-0 flex-col">
									<span className="truncate text-sm font-semibold">
										{currentName}
									</span>
									<span className="truncate text-xs text-muted-foreground">
										{data?.user?.email} · {data?.role}
									</span>
								</div>
							</div>
							<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-border bg-card px-3 py-2.5 text-xs">
								<Detail icon={Key} label="User ID" value={data?.user?.id} />
								<Detail
									icon={Building2}
									label="Organization"
									value={data?.organizationId}
								/>
								{data?.user?.stripeCustomerId && (
									<Detail
										icon={CreditCard}
										label="Customer"
										value={data.user.stripeCustomerId}
									/>
								)}
								{data?.user?.stripeSubscriptionId && (
									<Detail
										icon={CreditCard}
										label="Subscription"
										value={data.user.stripeSubscriptionId}
									/>
								)}
								{data?.user?.serversQuantity !== undefined && (
									<Detail
										icon={Server}
										label="Servers"
										text={String(data.user.serversQuantity)}
									/>
								)}
								{data?.createdAt && (
									<Detail
										icon={Calendar}
										label="Created"
										text={format(new Date(data.createdAt), "MMM d, yyyy")}
									/>
								)}
								<Detail
									icon={Fingerprint}
									label="2FA"
									text={data?.user?.twoFactorEnabled ? "Enabled" : "Disabled"}
									tone={data?.user?.twoFactorEnabled ? "success" : undefined}
								/>
							</dl>
							<Button onClick={handleStopImpersonating} variant="secondary">
								<XIcon className="size-4" />
								Stop impersonating
							</Button>
						</div>
					)}
				</div>
			)}

			<button
				type="button"
				onClick={() => setShowBar(!showBar)}
				aria-expanded={showBar}
				className={cn(
					"flex h-9 items-center gap-2 rounded-full border px-3 text-[13px] font-medium shadow-lg transition-colors",
					isImpersonating
						? "border-amber-500/40 bg-amber-500/15 text-amber-600 hover:bg-amber-500/25 dark:text-amber-400"
						: "border-border bg-popover text-muted-foreground hover:bg-accent hover:text-foreground",
				)}
			>
				{isImpersonating ? (
					<>
						<span className="size-1.5 animate-pulse rounded-full bg-amber-500" />
						<span className="max-w-48 truncate">Viewing as {currentName}</span>
					</>
				) : (
					<>
						<Shield className="size-3.5" />
						Support access
					</>
				)}
			</button>
		</div>
	);
};

const Initials = ({ name }: { name: string }) => (
	<span className="flex size-7 flex-none items-center justify-center rounded-full bg-input text-[11px] font-semibold uppercase">
		{name
			.split(/[\s@.]+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((part) => part[0])
			.join("")}
	</span>
);

const Detail = ({
	icon: Icon,
	label,
	value,
	text,
	tone,
}: {
	icon: typeof Key;
	label: string;
	value?: string | null;
	text?: string;
	tone?: "success";
}) => {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timer);
	}, [copied]);

	return (
		<>
			<dt className="flex items-center gap-1.5 text-muted-foreground">
				<Icon className="size-3.5" />
				{label}
			</dt>
			<dd
				className={cn(
					"flex min-w-0 items-center justify-end gap-1 font-mono",
					tone === "success" && "text-emerald-500",
				)}
			>
				<span className="truncate">{text ?? value ?? "—"}</span>
				{value && (
					<button
						type="button"
						aria-label={`Copy ${label}`}
						onClick={() => {
							copy(value);
							setCopied(true);
						}}
						className="flex size-5 flex-none items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						{copied ? (
							<CheckIcon className="size-3" />
						) : (
							<Copy className="size-3" />
						)}
					</button>
				)}
			</dd>
		</>
	);
};
