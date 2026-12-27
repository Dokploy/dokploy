import { parse } from "dotenv";
import { describe, expect, it } from "vitest";
import {
	createVariable,
	type EnvPart,
	type EnvVariable,
	isVariable,
	mergeEnv,
	parseEnv,
	setValue,
	stringifyEnv,
} from "~/lib/env-file";

const FILE = `# Database
DATABASE_URL="postgres://app:p@ss#1@db:5432/app" # primary

export TOKEN='a "quoted" value'
  INDENTED = spaced value   # note
EMPTY=
YAML_STYLE: yes
CERT="-----BEGIN-----
abc
-----END-----"
ESCAPED="one\\ntwo"
not a variable
URL=\${{project.HOST}}/path
# trailing comment
`;

const toObject = (parts: EnvPart[]) =>
	Object.fromEntries(
		parts.filter(isVariable).map((variable) => [variable.key, variable.value]),
	);

const edit = (env: string, key: string, value: string) => {
	const parts = parseEnv(env);
	const variable = parts
		.filter(isVariable)
		.find((part) => part.key === key) as EnvVariable;
	return stringifyEnv(setValue(parts, variable, value));
};

describe("env file", () => {
	it.each([
		["a full file", FILE],
		["no trailing line break", "A=1\nB=2"],
		["blank lines", "\n\nA=1\n\n\nB=2\n\n"],
		["only comments", "# A=1\n# B=2\n"],
		["an unclosed quote", "A=\"open\nB='x'\n"],
		["nothing", ""],
	])("reads %s like dotenv and writes it back unchanged", (_, env) => {
		const parts = parseEnv(env);
		expect(toObject(parts)).toEqual(parse(env));
		expect(stringifyEnv(parts)).toBe(env);
	});

	it("reads Windows line breaks like dotenv", () => {
		const env = "A=1\r\nB=2\r\n";
		expect(toObject(parseEnv(env))).toEqual(parse(env));
	});

	it("only changes the edited line", () => {
		expect(edit(FILE, "TOKEN", "new")).toBe(
			FILE.replace(`'a "quoted" value'`, "'new'"),
		);
	});

	it.each([
		"plain",
		"with spaces",
		" padded ",
		"has # hash",
		`it's`,
		`say "hi"`,
		`both ' and "`,
		"two\nlines",
		"back\\nslash",
		"$HOME and ${VAR}",
		"a=b=c",
		"`tick`",
		"",
	])("keeps %j intact through dotenv", (value) => {
		for (const env of ["A=1\nB=2\n", 'A="1"\nB=2\n', "A='1' # note\nB=2\n"]) {
			expect(parse(edit(env, "A", value))).toEqual({ A: value, B: "2" });
		}
	});

	it.each([
		["a later line ends with the same quote", "A=old\nB=tail'\n", "A", "'head"],
		["a trailing backslash", 'A="old"\nB=tail"\n', "A", "back\\"],
		["an earlier line has an unclosed quote", 'A="open\nB=old\n', "B", '5"'],
	])("doesn't merge variables when %s", (_, env, key, value) => {
		expect(parse(edit(env, key, value))).toEqual({
			...parse(env),
			[key]: value,
		});
	});

	it("doesn't merge variables on paste", () => {
		const { parts } = mergeEnv(parseEnv("B=tail'\n"), "A='head");
		const moved = mergeEnv(parseEnv("A=1\nB=tail'\n"), "A='head").parts;
		expect(parse(stringifyEnv(parts))).toEqual({ A: "'head", B: "tail'" });
		expect(parse(stringifyEnv(moved))).toEqual({ A: "'head", B: "tail'" });
	});

	it("never changes another variable, whatever is typed", () => {
		const pieces = ["'", '"', "`", "\\", "#", " ", "\n", "=", "a", "$"];
		let seed = 7;
		const random = (max: number) => {
			seed = (seed * 16807) % 2147483647;
			return seed % max;
		};
		const text = () =>
			Array.from({ length: random(6) }, () => pieces[random(10)]).join("");
		for (let i = 0; i < 5000; i++) {
			const env = ["A", "B", "C"]
				.map((key) => `${key}=${text().replaceAll("\n", "")}`)
				.join("\n");
			const before = parse(env);
			const key = Object.keys(before)[random(Object.keys(before).length)];
			if (!key) continue;
			const value = text();
			const parts = parseEnv(env);
			const variable = parts
				.filter(isVariable)
				.reverse()
				.find((part) => part.key === key) as EnvVariable;
			const next = setValue(parts, variable, value);
			const isKept = next
				.filter(isVariable)
				.some((part) => part.id === variable.id && part.unsupported);
			expect(parse(stringifyEnv(next))).toEqual(
				isKept ? before : { ...before, [key]: value },
			);
		}
	});

	it("keeps the previous value when the new one can't be written", () => {
		const parts = parseEnv("A=1\nB=2");
		const [variable] = parts.filter(isVariable);
		const next = setValue(parts, variable as EnvVariable, "#'\"`");
		expect(next.filter(isVariable)[0]?.unsupported).toBe(true);
		expect(stringifyEnv(next)).toBe("A=1\nB=2");
	});

	it("leaves out variables without a name", () => {
		expect(stringifyEnv([...parseEnv("A=1"), createVariable()])).toBe("A=1");
	});

	it("starts an added variable on its own line", () => {
		expect(stringifyEnv([...parseEnv("A=1"), createVariable("B", "2")])).toBe(
			"A=1\nB=2",
		);
	});

	it("updates existing variables and adds new ones on paste", () => {
		const { parts, added, updated } = mergeEnv(
			parseEnv("# keep\nA=1 # note\nB=2\n"),
			'# ignored\nB="two words"\nC=3',
		);
		expect({ added, updated }).toEqual({ added: 1, updated: 1 });
		expect(stringifyEnv(parts)).toBe('# keep\nA=1 # note\nB="two words"\nC=3');
	});
});
