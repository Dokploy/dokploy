import { useBlocker } from "@tanstack/react-router";
import { Undo2 } from "lucide-react";
import {
	createContext,
	type MutableRefObject,
	useCallback,
	useContext,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import type {
	DefaultValues,
	FieldValues,
	UseFormReturn,
} from "react-hook-form";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { type Draft, isSameValue, saveDrafts } from "./save-drafts";

type Register = (draft: Draft) => () => void;

const RegisterContext = createContext<Register | null>(null);
const SectionContext = createContext<string | null>(null);

export const DraftProvider = RegisterContext.Provider;
export const DraftSection = SectionContext.Provider;

type LeaveGuard = (leave: () => void) => void;

/** For leaving the service without a navigation, which the router can't block. Empty when nothing is unsaved. */
const LeaveGuardContext = createContext<MutableRefObject<
	LeaveGuard | undefined
> | null>(null);

export const LeaveGuardProvider = LeaveGuardContext.Provider;
export const useLeaveGuard = () => useRef<LeaveGuard | undefined>(undefined);

export const useDraftStore = () => {
	const [drafts, setDrafts] = useState<Draft[]>([]);
	const register = useCallback<Register>((draft) => {
		setDrafts((prev) => [...prev, draft]);
		return () => setDrafts((prev) => prev.filter((d) => d !== draft));
	}, []);
	return { drafts, register };
};

export const useSettingsDraft = ({
	label,
	isDirty,
	...handlers
}: Pick<Draft, "label" | "save" | "discard"> &
	Partial<Pick<Draft, "validate">> & { isDirty: boolean }) => {
	const register = useContext(RegisterContext);
	const sectionId = useContext(SectionContext);
	const key = useId();
	const latest = useRef(handlers);
	useEffect(() => {
		latest.current = handlers;
	});
	useEffect(() => {
		if (!isDirty || !register || !sectionId) return;
		return register({
			key,
			sectionId,
			label,
			validate: async () => (await latest.current.validate?.()) ?? true,
			save: () => latest.current.save(),
			discard: () => latest.current.discard(),
		});
	}, [isDirty, register, sectionId, key, label]);
};

export const useSettingsForm = <T extends FieldValues, O>({
	label,
	form,
	saved,
	onSubmit,
	adopt = false,
	enabled = true,
}: {
	label: string;
	form: UseFormReturn<T, unknown, O>;
	/** What the server has now; undefined while loading. */
	saved: DefaultValues<T> | undefined;
	onSubmit: (values: O) => Promise<void>;
	/** Saving would switch the service to this source, so a valid form counts as a change even when untouched. */
	adopt?: boolean;
	enabled?: boolean;
}) => {
	const isEdited = !isSameValue(form.watch(), form.formState.defaultValues);
	const isDirty =
		enabled && (isEdited || (adopt && !!saved && form.formState.isValid));

	// The page polls the service, so new data only replaces the form while it has no edits.
	const savedKey = saved && JSON.stringify(saved);
	const latestSaved = useRef(saved);
	latestSaved.current = saved;
	useEffect(() => {
		if (savedKey === undefined || isEdited) return;
		form.reset(latestSaved.current);
	}, [savedKey, isEdited, form]);

	useSettingsDraft({
		label,
		isDirty,
		validate: () => form.trigger(undefined, { shouldFocus: true }),
		save: async () => {
			let isValid = false;
			await form.handleSubmit(async (values) => {
				isValid = true;
				const submitted = structuredClone(form.getValues());
				await onSubmit(values);
				// Keeps anything typed while the request was running as a new edit.
				form.reset(submitted, { keepValues: true });
			})();
			// handleSubmit resolves without submitting when the form turned invalid after the first check.
			if (!isValid) throw new Error("Not saved, check its value.");
		},
		discard: () => form.reset(),
	});
};

export const DraftDot = ({ className }: { className?: string }) => (
	<span
		aria-hidden
		className={cn(
			"inline-block size-1.5 shrink-0 rounded-full bg-yellow-600 dark:bg-yellow-500",
			className,
		)}
	/>
);

const listLabels = (drafts: Pick<Draft, "label">[]) =>
	new Intl.ListFormat("en").format([...new Set(drafts.map((d) => d.label))]);

export const UnsavedChanges = ({
	drafts,
	visible,
	onOpen,
}: {
	drafts: Draft[];
	visible: boolean;
	onOpen: (draft: Draft) => Promise<void>;
}) => {
	const [isSaving, setIsSaving] = useState(false);
	const [error, setError] = useState<string>();
	const hasDrafts = drafts.length > 0;

	useEffect(() => {
		if (!hasDrafts) setError(undefined);
	}, [hasDrafts]);

	const blocker = useBlocker({
		shouldBlockFn: ({ current, next }) => {
			const service = (location: typeof current) =>
				(location.search as { service?: string }).service;
			return (
				current.pathname !== next.pathname || service(current) !== service(next)
			);
		},
		enableBeforeUnload: hasDrafts,
		disabled: !hasDrafts,
		withResolver: true,
	});

	const leaveGuard = useContext(LeaveGuardContext);
	const [pendingLeave, setPendingLeave] = useState<() => void>();
	useEffect(() => {
		if (!leaveGuard || !hasDrafts) return;
		leaveGuard.current = (leave) => setPendingLeave(() => leave);
		return () => {
			leaveGuard.current = undefined;
		};
	}, [leaveGuard, hasDrafts]);

	const saveAll = async () => {
		if (isSaving) return;
		setIsSaving(true);
		setError(undefined);
		try {
			const result = await saveDrafts(drafts);
			if ("invalid" in result) {
				const { invalid } = result;
				setError(`Nothing saved yet. Check ${invalid.label}.`);
				await onOpen(invalid);
				// Fields in a hidden section can only take focus now.
				await invalid.validate();
				return;
			}
			if (result.saved.length) {
				toast.success(`${listLabels(result.saved)} saved`, {
					description: "Deploy the service to make it live.",
				});
			}
			if (result.failed.length) {
				setError(
					result.failed
						.map(({ draft, message }) => `${draft.label}: ${message}`)
						.join(" "),
				);
			}
		} finally {
			setIsSaving(false);
		}
	};

	useEffect(() => {
		if (!visible || !hasDrafts) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyS") return;
			e.preventDefault();
			saveAll();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	});

	return (
		<>
			{hasDrafts && visible && (
				<section
					aria-label="Unsaved changes"
					className="absolute inset-x-0 bottom-0 z-10 flex animate-in flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border bg-popover px-4 py-3 text-popover-foreground shadow-[0_12px_32px_-8px_rgba(0,0,0,0.25)] duration-200 ease-out fade-in-0 slide-in-from-bottom-3 motion-reduce:animate-none md:right-5 md:bottom-5 md:left-auto md:w-72 md:rounded-xl md:border dark:border-foreground/20 dark:shadow-[0_12px_32px_-4px_rgba(0,0,0,0.8)]"
				>
					<p
						role="status"
						className="flex items-center gap-2 text-sm font-medium"
					>
						<DraftDot />
						{drafts.length === 1
							? "1 unsaved change"
							: `${drafts.length} unsaved changes`}
					</p>
					<ul className="hidden w-full flex-col md:flex">
						{drafts.map((draft) => (
							<li key={draft.key} className="flex items-center gap-2 pl-3.5">
								<button
									type="button"
									onClick={() => onOpen(draft)}
									className="min-h-7 min-w-0 flex-1 truncate text-left text-[13px] text-muted-foreground transition-colors hover:text-foreground"
								>
									{draft.label}
								</button>
								{drafts.length > 1 && (
									<Button
										type="button"
										variant="ghost"
										size="icon-sm"
										className="size-7 text-muted-foreground"
										aria-label={`Discard ${draft.label}`}
										title="Discard this change"
										disabled={isSaving}
										onClick={draft.discard}
									>
										<Undo2 className="size-3.5" />
									</Button>
								)}
							</li>
						))}
					</ul>
					{error && (
						<p
							role="alert"
							className="order-first w-full text-[13px] text-destructive md:order-none md:pl-3.5"
						>
							{error}
						</p>
					)}
					<div className="ml-auto flex gap-2">
						<Button
							type="button"
							variant="ghost"
							size="sm"
							disabled={isSaving}
							onClick={() => {
								for (const draft of drafts) draft.discard();
							}}
						>
							{drafts.length === 1 ? "Discard" : "Discard all"}
						</Button>
						<Button
							type="button"
							size="sm"
							isLoading={isSaving}
							onClick={saveAll}
						>
							{drafts.length === 1 ? "Save" : "Save all"}
						</Button>
					</div>
				</section>
			)}
			<AlertDialog
				open={blocker.status === "blocked" || !!pendingLeave}
				onOpenChange={(open) => {
					if (open) return;
					blocker.reset?.();
					setPendingLeave(undefined);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Leave without saving?</AlertDialogTitle>
						<AlertDialogDescription>
							Your changes to {listLabels(drafts)} will be lost.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Keep editing</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => {
								blocker.proceed?.();
								pendingLeave?.();
							}}
						>
							Discard and leave
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
};
