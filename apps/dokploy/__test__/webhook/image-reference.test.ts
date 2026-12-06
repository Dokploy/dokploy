import { describe, expect, it } from "vitest";
import { splitImageReference } from "@dokploy/server/utils/image-reference";

describe("splitImageReference", () => {
	it.each([
		["myorg/app:42", "myorg/app", "42"],
		["myorg/app:2024", "myorg/app", "2024"],
		["ghcr.io/owner/repo:12345", "ghcr.io/owner/repo", "12345"],
		["localhost:5000/my-app:7", "localhost:5000/my-app", "7"],
		[
			"registry:5000/fedora/httpd:version1.0",
			"registry:5000/fedora/httpd",
			"version1.0",
		],
	])("keeps the tag in %s", (image, name, tag) => {
		expect(splitImageReference(image)).toEqual({ name, tag });
	});

	it.each([
		["myorg/app", "myorg/app"],
		["localhost:5000/my-app", "localhost:5000/my-app"],
		["registry:5000/fedora/httpd", "registry:5000/fedora/httpd"],
	])("does not treat the registry port in %s as a tag", (image, name) => {
		expect(splitImageReference(image)).toEqual({ name, tag: null });
	});
});
