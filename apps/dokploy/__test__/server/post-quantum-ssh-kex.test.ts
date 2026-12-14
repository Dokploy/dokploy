import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { Client, Server, utils } from "ssh2";
import { describe, expect, it } from "vitest";

const requireFromSsh2 = createRequire(require.resolve("ssh2"));
const sntrup761 = requireFromSsh2("./protocol/crypto/sntrup761.js");
const { mlkem768Supported } = requireFromSsh2("./protocol/crypto/pq-kem.js");
const { DEFAULT_KEX } = requireFromSsh2("./protocol/constants.js");

// Same byte stream the C harness fed to OpenSSH's randombytes() when it
// produced fixtures/sntrup761-vectors.txt: SHA-512(seed || be32(block)).
const deterministicStream = (seed: string) => {
	let counter = 0;
	let block = Buffer.alloc(0);
	let offset = 0;
	return (length: number) => {
		const out = Buffer.alloc(length);
		for (let i = 0; i < length; i++) {
			if (offset === block.length) {
				const index = Buffer.alloc(4);
				index.writeUInt32BE(counter++);
				block = createHash("sha512").update(seed).update(index).digest();
				offset = 0;
			}
			out[i] = block[offset++] as number;
		}
		return out;
	};
};

const sha256 = (data: Buffer) =>
	createHash("sha256").update(data).digest("hex");

const handshake = (kex: string) =>
	new Promise<string>((resolve, reject) => {
		const hostKey = utils.generateKeyPairSync("ed25519").private;
		const server = new Server(
			{ hostKeys: [hostKey], algorithms: { kex: [kex as never] } },
			(connection) => {
				connection.on("authentication", (ctx) => ctx.accept());
				connection.on("error", () => {});
			},
		);
		server.listen(0, "127.0.0.1", () => {
			const client = new Client();
			let negotiated = "";
			client
				.on("handshake", (info) => {
					negotiated = info.kex;
				})
				.on("ready", () => {
					client.end();
					server.close();
					resolve(negotiated);
				})
				.on("error", (err) => {
					server.close();
					reject(err);
				})
				.connect({
					host: "127.0.0.1",
					port: (server.address() as AddressInfo).port,
					username: "dokploy",
					password: "test",
					algorithms: { kex: [kex as never] },
				});
		});
	});

describe("post-quantum SSH key exchange (patches/ssh2@1.16.0.patch)", () => {
	it("prefers hybrid post-quantum key exchanges over classical ones", () => {
		const expected = [
			...(mlkem768Supported ? ["mlkem768x25519-sha256"] : []),
			"sntrup761x25519-sha512",
			"sntrup761x25519-sha512@openssh.com",
		];
		expect(DEFAULT_KEX.slice(0, expected.length)).toEqual(expected);
	});

	it.each(["sntrup761x25519-sha512", "sntrup761x25519-sha512@openssh.com"])(
		"completes a %s handshake",
		async (kex) => {
			expect(await handshake(kex)).toBe(kex);
		},
	);

	it.skipIf(!mlkem768Supported)(
		"completes a mlkem768x25519-sha256 handshake",
		async () => {
			expect(await handshake("mlkem768x25519-sha256")).toBe(
				"mlkem768x25519-sha256",
			);
		},
	);

	it("sntrup761 agrees on the shared key and rejects tampered ciphertexts", () => {
		const { publicKey, secretKey } = sntrup761.keypair();
		expect(publicKey.length).toBe(sntrup761.PUBLICKEY_BYTES);
		expect(secretKey.length).toBe(sntrup761.SECRETKEY_BYTES);

		const { ciphertext, sharedKey } = sntrup761.encapsulate(publicKey);
		expect(ciphertext.length).toBe(sntrup761.CIPHERTEXT_BYTES);
		expect(sntrup761.decapsulate(ciphertext, secretKey).equals(sharedKey)).toBe(
			true,
		);

		const tampered = Buffer.from(ciphertext);
		tampered.writeUInt8(tampered.readUInt8(0) ^ 1, 0);
		expect(sntrup761.decapsulate(tampered, secretKey).equals(sharedKey)).toBe(
			false,
		);
	});

	it("matches the vectors produced by OpenSSH's sntrup761.c", () => {
		const vectors = readFileSync(
			`${__dirname}/fixtures/sntrup761-vectors.txt`,
			"utf8",
		)
			.split("\n")
			.filter((line) => line && !line.startsWith("#"));
		expect(vectors.length).toBeGreaterThan(0);

		for (const vector of vectors) {
			const [index = ""] = vector.split(" ");
			const i = Number(index);
			const { publicKey, secretKey } = sntrup761.keypair(
				deterministicStream(`dokploy-sntrup761-k${i}`),
			);
			const { ciphertext, sharedKey } = sntrup761.encapsulate(
				publicKey,
				deterministicStream(`dokploy-sntrup761-e${i}`),
			);
			const decapsulated = sntrup761.decapsulate(ciphertext, secretKey);
			const tampered = Buffer.from(ciphertext);
			tampered.writeUInt8(
				tampered.readUInt8(i % tampered.length) ^ (1 << (i % 8)),
				i % tampered.length,
			);
			const actual = [
				i,
				sha256(publicKey),
				sha256(secretKey),
				sha256(ciphertext),
				sha256(sharedKey),
				decapsulated.equals(sharedKey) ? "ok" : "DECFAIL",
				sha256(sntrup761.decapsulate(tampered, secretKey)),
			].join(" ");
			expect(actual).toBe(vector);
		}
	});
});
