import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	data: undefined as Record<string, unknown> | undefined,
	isDirty: false,
	reset: vi.fn(),
	slot: 0,
	deps: [] as (readonly unknown[] | undefined)[],
}));

// There is no DOM in these tests, so the forms are called as plain functions and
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

vi.mock("react-hook-form", async (importOriginal) => {
	const form = {
		reset: state.reset,
		watch: () => undefined,
		getValues: () => undefined,
		handleSubmit: () => () => {},
		control: {},
		get formState() {
			return { isDirty: state.isDirty, isSubmitSuccessful: false };
		},
	};
	return {
		...(await importOriginal<typeof import("react-hook-form")>()),
		useForm: () => form,
	};
});

vi.mock("@tanstack/react-router", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tanstack/react-router")>()),
	useNavigate: () => vi.fn(),
}));

vi.mock("~/utils/api", () => {
	const procedure = (path: string) => ({
		useQuery: () => ({
			data: /^(application|compose)\.one$/.test(path) ? state.data : undefined,
			refetch: vi.fn(),
		}),
		useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
	});
	const router = (name: string) =>
		new Proxy({}, { get: (_, key) => procedure(`${name}.${String(key)}`) });
	return {
		api: new Proxy(
			{},
			{
				get: (_, key) =>
					key === "useUtils" ? () => ({}) : router(String(key)),
			},
		),
	};
});

const application = "~/components/dashboard/application/general/generic";
const compose = "~/components/dashboard/compose/general";

type Form = (props: Record<string, string>) => unknown;

const forms: [string, string, () => Promise<Form>][] = [
	[
		"application git",
		"applicationId",
		async () =>
			(await import(`${application}/save-git-provider`)).SaveGitProvider,
	],
	[
		"application upload",
		"applicationId",
		async () => (await import(`${application}/save-drag-n-drop`)).SaveDragNDrop,
	],
	[
		"application azure devops",
		"applicationId",
		async () =>
			(await import(`${application}/save-azure-devops-provider`))
				.SaveAzureDevopsProvider,
	],
	[
		"compose git",
		"composeId",
		async () =>
			(await import(`${compose}/generic/save-git-provider-compose`))
				.SaveGitProviderCompose,
	],
	[
		"compose github",
		"composeId",
		async () =>
			(await import(`${compose}/generic/save-github-provider-compose`))
				.SaveGithubProviderCompose,
	],
	[
		"compose file",
		"composeId",
		async () =>
			(await import(`${compose}/compose-file-editor`)).ComposeFileEditor,
	],
];

describe.each(forms)("%s form", (_name, idKey, load) => {
	let render: (id: string, data?: Record<string, unknown>) => void;

	beforeEach(async () => {
		state.isDirty = false;
		state.deps = [];
		state.reset.mockClear();
		const Component = await load();
		vi.stubGlobal("document", { addEventListener: vi.fn() });
		render = (id, data) => {
			state.slot = 0;
			state.data = data && { [idKey]: id, ...data };
			Component({
				id,
				[idKey]: id,
				type: idKey === "composeId" ? "compose" : "application",
			});
		};
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("fills in once the service has loaded", () => {
		render("one");
		expect(state.reset).not.toHaveBeenCalled();

		render("one", {});
		expect(state.reset).toHaveBeenCalledOnce();
	});

	it("keeps unsaved edits when a poll returns new data", () => {
		render("one", {});
		state.reset.mockClear();

		state.isDirty = true;
		render("one", { deployments: [{ status: "running" }] });
		render("one", { deployments: [{ status: "done" }] });

		expect(state.reset).not.toHaveBeenCalled();
	});

	it("fills in again for another service", () => {
		render("one", {});
		state.reset.mockClear();

		render("two", {});

		expect(state.reset).toHaveBeenCalledOnce();
	});
});
