import { afterEach, describe, expect, it, vi } from "vitest";
import {
	getCertificateChainExpirationDetails,
	getExpirationStatus,
} from "@/components/dashboard/settings/certificates/utils";

const certificate = `-----BEGIN CERTIFICATE-----
MIIBYDCCAQagAwIBAgIUJhmCEfg00IJRKTNzdbxYVxrhiWYwCgYIKoZIzj0EAwIw
FjEUMBIGA1UEAwwLZXhhbXBsZS5jb20wHhcNMjUwMTAxMDAwMDAwWhcNMjYwMTAx
MTIwMDAwWjAWMRQwEgYDVQQDDAtleGFtcGxlLmNvbTBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABN3YBNAAv+qD3qq2ZMrCkhT5TNqv9ThPoHna3msOVoiYl7s/aFXD
3LnDvgumVTrslR0cX6Ivic/4LVdR8QaKvUWjMjAwMB0GA1UdDgQWBBSVlYySiEzP
LUkxv2Od1L6sl21RnzAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gAMEUC
IQCSWuhMauHqvAKWih5mZCoqyba4GYbxnn/PefLygXySmgIgd5HJ7SMUijpIZss2
yqiCc19u3NhCWr7Co3Eom2/Savc=
-----END CERTIFICATE-----`;
const chain = `${certificate}\n${certificate}`;

const statusesAt = (now: string) => {
	vi.useFakeTimers({ now: new Date(now) });
	return [
		getExpirationStatus(certificate).status,
		getExpirationStatus(chain).status,
		...getCertificateChainExpirationDetails(chain).map(({ status }) => status),
	];
};

describe("certificate expiration (expires 2026-01-01T12:00:00Z)", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it.each([
		["2025-11-01T12:00:00Z", "valid"],
		["2026-01-01T09:00:00Z", "warning"],
		["2026-01-01T15:00:00Z", "expired"],
		["2026-01-03T12:00:00Z", "expired"],
	])("at %s the status is %s", (now, status) => {
		expect(statusesAt(now)).toEqual([status, status, status, status]);
	});
});
