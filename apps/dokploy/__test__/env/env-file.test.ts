import { parse } from "dotenv";
import { describe, expect, it } from "vitest";
import {
	createVariable,
	type EnvPart,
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

const edit = (env: string, key: string, value: string) =>
	stringifyEnv(
		parseEnv(env).map((part) =>
			isVariable(part) && part.key === key ? setValue(part, value) : part,
		),
	);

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

	it("keeps the previous value when the new one can't be written", () => {
		const [variable] = parseEnv("A=1").filter(isVariable);
		const next = setValue(variable!, "#'\"`");
		expect(next.unsupported).toBe(true);
		expect(stringifyEnv([next])).toBe("A=1");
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
