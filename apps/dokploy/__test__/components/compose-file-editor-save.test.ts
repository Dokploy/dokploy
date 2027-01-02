import { createFormControl } from "react-hook-form";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ComposeFileEditor } from "~/components/dashboard/compose/general/compose-file-editor";

const A = "services: {a: {image: a}}\n";
const B = "services: {b: {image: b}}\n";
const C = "services: {c: {image: c}}\n";

const state = vi.hoisted(() => ({
	form: undefined as any,
	saved: "",
	finishSave: () => {},
	slot: 0,
	deps: [] as (readonly unknown[] | undefined)[],
}));

// There is no DOM in these tests, so the editor is called as a plain function and
// effects run by React's rule: again only when a dependency changed.
vi.mock("react", async (importOriginal) => ({
	...(await importOriginal<typeof import("react")>()),
	useState: (initial: unknown) => [initial, vi.fn()],
	useEffect: (effect: () => void, deps?: readonly unknown[]) => {
		const slot = state.slot++;
		const previous = state.deps[slot];
		state.deps[slot] = deps;
		if (!previous || !deps || deps.some((d, i) => !Object.is(d, previous[i]))) {
			effect();
		}
	},
}));

vi.mock("react-hook-form", async (importOriginal) => ({
	...(await importOriginal<typeof import("react-hook-form")>()),
	useForm: () => state.form,
}));

vi.mock("~/utils/api", () => ({
	api: {
		useUtils: () => ({
			compose: { getConvertedCompose: { invalidate: vi.fn() } },
		}),
		user: { getPermissions: { useQuery: () => ({ data: undefined }) } },
		compose: {
			one: {
				useQuery: () => ({
					data: { composeFile: state.saved },
					refetch: vi.fn(),
				}),
			},
			update: {
				useMutation: () => ({
					isPending: false,
					mutateAsync: ({ composeFile }: { composeFile: string }) =>
						new Promise<void>((resolve) => {
							state.finishSave = () => {
								state.saved = composeFile;
								resolve();
							};
						}),
				}),
			},
		},
	},
}));

let keydown: (event: object) => void;
const render = () => {
	state.slot = 0;
	ComposeFileEditor({ composeId: "one" });
};
const type = (text: string) => {
	state.form.setValue("composeFile", text, { shouldDirty: true });
	render();
};
const text = () => state.form.getValues("composeFile");
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const save = async () => {
	keydown({ ctrlKey: true, code: "KeyS", preventDefault: () => {} });
	await flush();
};
const finishSave = async () => {
	state.finishSave();
	await flush();
	render();
};

beforeEach(() => {
	const { control, ...form } = createFormControl({
		defaultValues: { composeFile: "" },
	});
	state.form = {
		...form,
		control,
		get formState() {
			// useForm keeps isDirty in step with this on every render
			return { isDirty: control._getDirty() };
		},
	};
	state.deps = [];
	state.saved = A;
	vi.stubGlobal("document", {
		addEventListener: (_: string, listener: typeof keydown) => {
			keydown = listener;
		},
	});
	render();
	expect(text()).toBe(A);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

it("keeps text typed during a save, and an undo back to the original", async () => {
	type(B);
	await save();
	type(C);
	await finishSave();
	expect(text()).toBe(C);

	type(A);
	render();
	expect(text()).toBe(A);

	type(B);
	expect(state.form.formState.isDirty).toBe(false);
});

it("follows the server again after a save", async () => {
	type(B);
	await save();
	await finishSave();
	expect(text()).toBe(B);

	state.saved = C;
	state.deps = [];
	render();
	expect(text()).toBe(C);
});
