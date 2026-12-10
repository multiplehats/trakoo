import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	AutoSendWebhookError,
	verifyAutoSendWebhook,
} from "@/providers/server";

const secret = "whsec_test";
const now = Date.parse("2026-12-10T12:00:00.000Z");

const openedPayload = JSON.stringify({
	type: "email.opened",
	createdAt: "2026-12-10T11:59:59.000Z",
	data: {
		emailId: "email-1",
		from: { email: "hello@example.com", name: "Example" },
		to: { email: "jane@example.com", name: "Jane" },
		subject: "Welcome",
		test: false,
	},
});

function sign(body: string, key = secret): string {
	return createHmac("sha256", key).update(body).digest("hex");
}

function headersFor(body: string, overrides: Record<string, string> = {}) {
	return {
		"x-webhook-signature": sign(body),
		"x-webhook-timestamp": String(now - 1000),
		"x-webhook-delivery-id": "delivery-1",
		"x-webhook-event": "email.opened",
		...overrides,
	};
}

async function rejection(promise: Promise<unknown>): Promise<string> {
	const error = await promise.then(
		() => undefined,
		(reason: unknown) => reason,
	);
	expect(error).toBeInstanceOf(AutoSendWebhookError);
	return (error as AutoSendWebhookError).code;
}

describe("verifyAutoSendWebhook", () => {
	it("returns the typed event of a correctly signed delivery", async () => {
		const event = await verifyAutoSendWebhook({
			body: openedPayload,
			headers: headersFor(openedPayload),
			secret,
			now,
		});

		expect(event).toEqual({
			type: "email.opened",
			createdAt: "2026-12-10T11:59:59.000Z",
			data: JSON.parse(openedPayload).data,
			deliveryId: "delivery-1",
			timestamp: now - 1000,
		});
		if (event.type === "email.opened") {
			expect(event.data.to?.email).toBe("jane@example.com");
		}
	});

	it("accepts a Headers object, mixed-case header names and a byte body", async () => {
		const headers = new Headers(headersFor(openedPayload));
		await expect(
			verifyAutoSendWebhook({
				body: new TextEncoder().encode(openedPayload),
				headers,
				secret,
				now,
			}),
		).resolves.toMatchObject({ type: "email.opened" });

		await expect(
			verifyAutoSendWebhook({
				body: new TextEncoder().encode(openedPayload).buffer,
				headers: {
					"X-Webhook-Signature": sign(openedPayload).toUpperCase(),
					"X-Webhook-Timestamp": [String(now)],
				},
				secret,
				now,
			}),
		).resolves.toMatchObject({ type: "email.opened" });
	});

	it("ignores whitespace around the secret", async () => {
		await expect(
			verifyAutoSendWebhook({
				body: openedPayload,
				headers: headersFor(openedPayload),
				secret: `${secret}\n`,
				now,
			}),
		).resolves.toMatchObject({ type: "email.opened" });
	});

	it("rejects a body that was changed after signing", async () => {
		const tampered = openedPayload.replace("jane@", "mallory@");
		expect(
			await rejection(
				verifyAutoSendWebhook({
					body: tampered,
					headers: headersFor(openedPayload),
					secret,
					now,
				}),
			),
		).toBe("invalid_signature");
	});

	it("rejects a signature made with another secret", async () => {
		expect(
			await rejection(
				verifyAutoSendWebhook({
					body: openedPayload,
					headers: headersFor(openedPayload, {
						"x-webhook-signature": sign(openedPayload, "other"),
					}),
					secret,
					now,
				}),
			),
		).toBe("invalid_signature");
	});

	it.each(["", "not-hex", "ab".repeat(31), "zz".repeat(32)])(
		"rejects the malformed signature %j",
		async (signature) => {
			const code = await rejection(
				verifyAutoSendWebhook({
					body: openedPayload,
					headers: headersFor(openedPayload, {
						"x-webhook-signature": signature,
					}),
					secret,
					now,
				}),
			);
			expect(["missing_signature", "invalid_signature"]).toContain(code);
		},
	);

	it("rejects a delivery without a signature", async () => {
		expect(
			await rejection(
				verifyAutoSendWebhook({
					body: openedPayload,
					headers: { "x-webhook-timestamp": String(now) },
					secret,
					now,
				}),
			),
		).toBe("missing_signature");
	});

	it("requires a secret", async () => {
		expect(
			await rejection(
				verifyAutoSendWebhook({
					body: openedPayload,
					headers: headersFor(openedPayload),
					secret: "",
					now,
				}),
			),
		).toBe("missing_secret");
	});

	it("rejects a delivery without a timestamp", async () => {
		expect(
			await rejection(
				verifyAutoSendWebhook({
					body: openedPayload,
					headers: { "x-webhook-signature": sign(openedPayload) },
					secret,
					now,
				}),
			),
		).toBe("missing_timestamp");
	});

	it.each([
		["too old", now - 5 * 60 * 1000 - 1],
		["too far ahead", now + 60 * 1000 + 1],
	])("rejects a timestamp %s", async (_label, timestamp) => {
		expect(
			await rejection(
				verifyAutoSendWebhook({
					body: openedPayload,
					headers: headersFor(openedPayload, {
						"x-webhook-timestamp": String(timestamp),
					}),
					secret,
					now,
				}),
			),
		).toBe("stale_timestamp");
	});

	it("honours a custom tolerance", async () => {
		await expect(
			verifyAutoSendWebhook({
				body: openedPayload,
				headers: headersFor(openedPayload, {
					"x-webhook-timestamp": String(now - 20 * 60 * 1000),
				}),
				secret,
				now,
				tolerance: 30 * 60 * 1000,
			}),
		).resolves.toMatchObject({ type: "email.opened" });
	});

	it.each([
		["not JSON", "{"],
		["not an event", JSON.stringify({ hello: "world" })],
		["an event without data", JSON.stringify({ type: "email.sent" })],
		[
			"an event without createdAt",
			JSON.stringify({ type: "email.sent", data: { emailId: "e" } }),
		],
	])("rejects a signed body that is %s", async (_label, body) => {
		expect(
			await rejection(
				verifyAutoSendWebhook({
					body,
					headers: headersFor(body),
					secret,
					now,
				}),
			),
		).toBe("invalid_payload");
	});
});
