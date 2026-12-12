import { describe, expect, it } from "vitest";
import {
	getAvatarFromSelection,
	getAvatarType,
	getSolidColorAvatarSrc,
	isSolidColorAvatar,
} from "@/lib/avatar-utils";

const decodeSvg = (src: string | undefined) =>
	decodeURIComponent(src?.replace("data:image/svg+xml,", "") ?? "");

describe("getSolidColorAvatarSrc", () => {
	it("turns a hex color into an SVG image filled with that color", () => {
		const src = getSolidColorAvatarSrc("#e11d48");

		expect(src?.startsWith("data:image/svg+xml,")).toBe(true);
		expect(decodeSvg(src)).toContain('fill="#e11d48"');
	});

	it("accepts the color: prefix", () => {
		expect(decodeSvg(getSolidColorAvatarSrc("color:#00ff00"))).toContain(
			'fill="#00ff00"',
		);
	});

	it("returns undefined for values that are not a solid color", () => {
		for (const value of [
			undefined,
			null,
			"",
			"color",
			"upload",
			"/avatars/avatar-1.png",
			"data:image/png;base64,AAAA",
			"#fff",
			'#e11d48"/><script>',
			"color:red",
		]) {
			expect(getSolidColorAvatarSrc(value)).toBeUndefined();
		}
	});
});

describe("getAvatarType", () => {
	it("maps each stored avatar value to its radio option", () => {
		expect(getAvatarType("")).toBe("");
		expect(getAvatarType("data:image/png;base64,AAAA")).toBe("upload");
		expect(getAvatarType("#e11d48")).toBe("color");
		expect(getAvatarType("/avatars/avatar-1.png")).toBe(
			"/avatars/avatar-1.png",
		);
	});
});

describe("getAvatarFromSelection", () => {
	it("keeps the current avatar when the upload or color picker is opened and cancelled", () => {
		for (const current of [
			"#e11d48",
			"/avatars/avatar-3.png",
			"data:image/png;base64,AAAA",
			"",
		]) {
			expect(getAvatarFromSelection("upload", current)).toBe(current);
			expect(getAvatarFromSelection("color", current)).toBe(current);
		}
	});

	it("never stores the option names themselves", () => {
		expect(getAvatarFromSelection("upload", undefined)).toBe("");
		expect(getAvatarFromSelection("color", null)).toBe("");
	});

	it("stores a preset avatar or no avatar as selected", () => {
		expect(getAvatarFromSelection("/avatars/avatar-3.png", "#e11d48")).toBe(
			"/avatars/avatar-3.png",
		);
		expect(getAvatarFromSelection("", "#e11d48")).toBe("");
	});
});

describe("isSolidColorAvatar", () => {
	it("only matches six digit hex colors", () => {
		expect(isSolidColorAvatar("#e11d48")).toBe(true);
		expect(isSolidColorAvatar("#fff")).toBe(false);
		expect(isSolidColorAvatar("color")).toBe(false);
	});
});
