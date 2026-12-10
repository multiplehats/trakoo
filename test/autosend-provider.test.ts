import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServerAnalytics } from "@/server";
import { defineEvents, typed } from "@/index";
import { AutoSendServerProvider } from "@/providers/server";

const fetchMock = vi.fn();

function ok(status = 201): Response {
	return new Response(JSON.stringify({ success: true, data: {} }), { status });
}

function failure(
	status: number,
	code: string,
	message = "secret detail",
): Response {
	return new Response(
		JSON.stringify({ success: false, error: { message, code } }),
		{ status },
	);
}

function requestAt(index: number): {
	url: string;
	init: RequestInit;
	body: unknown;
} {
	const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
	return { url, init, body: JSON.parse(init.body as string) };
}

async function createProvider(
	config: Partial<ConstructorParameters<typeof AutoSendServerProvider>[0]> = {},
) {
	const provider = new AutoSendServerProvider({ apiKey: "AS_test", ...config });
	await provider.initialize();
	return provider;
}

describe("AutoSendServerProvider", () => {
	let warnSpy: ReturnType<typeof vi.spyOn>;
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		fetchMock.mockReset();
		fetchMock.mockResolvedValue(ok());
		vi.stubGlobal("fetch", fetchMock);
		warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		warnSpy.mockRestore();
		errorSpy.mockRestore();
	});

	describe("initialize", () => {
		it("requires an apiKey", async () => {
			const provider = new AutoSendServerProvider({ apiKey: "" });
			await expect(provider.initialize()).rejects.toThrow(
				"AutoSend requires an apiKey",
			);
		});

		it("requires a projectId with an account key", async () => {
			const provider = new AutoSendServerProvider({ apiKey: "ASA_account" });
			await expect(provider.initialize()).rejects.toThrow("projectId");
		});

		it("warns about a key with an unknown prefix", async () => {
			await createProvider({ apiKey: "sk_live" });
			expect(warnSpy).toHaveBeenCalledOnce();
		});

		it("does nothing when disabled", async () => {
			const provider = new AutoSendServerProvider({
				apiKey: "",
				enabled: false,
			});
			await provider.initialize();
			await provider.identify("user@example.com");
			expect(fetchMock).not.toHaveBeenCalled();
		});
	});

	describe("identify", () => {
		it("upserts the contact by email, with its user ID, name and properties", async () => {
			const provider = await createProvider();

			await provider.identify("user-1", {
				email: "user@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
				plan: "pro",
				seats: 3,
				trial: false,
				signedUpAt: new Date("2026-01-02T03:04:05.000Z"),
				nested: { ignored: true },
				list: ["ignored"],
				blank: "",
				missing: null,
				city: "London",
				userId: "spoofed",
			});

			const { url, init, body } = requestAt(0);
			expect(url).toBe("https://api.autosend.com/v1/contacts/email");
			expect(init.method).toBe("POST");
			expect(init.headers).toEqual({
				Authorization: "Bearer AS_test",
				"Content-Type": "application/json",
			});
			expect(body).toEqual({
				email: "user@example.com",
				userId: "user-1",
				firstName: "Ada",
				lastName: "Lovelace",
				contactProperties: {
					plan: "pro",
					seats: 3,
					trial: false,
					signedUpAt: "2026-01-02T03:04:05.000Z",
				},
			});
		});

		it("uses an email userId as the email and sends no userId", async () => {
			const provider = await createProvider();

			await provider.identify("user@example.com");

			expect(requestAt(0).body).toEqual({ email: "user@example.com" });
		});

		it("skips a user without an email", async () => {
			const provider = await createProvider();

			await provider.identify("user-1", { plan: "pro" });

			expect(fetchMock).not.toHaveBeenCalled();
			expect(warnSpy.mock.calls[0]?.[0]).toContain("email");
		});

		it("warns, by name only, about properties AutoSend skipped", async () => {
			const provider = await createProvider();
			// AutoSend's response to an upsert with undeclared properties.
			fetchMock.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						success: true,
						data: { email: "user@example.com" },
						message:
							"Contact updated successfully. Invalid custom fields skipped: plan, seats, injected",
					}),
					{ status: 200 },
				),
			);

			await provider.identify("user@example.com", {
				plan: "secret_plan_value",
				seats: 3,
				company: "Acme",
			});

			expect(warnSpy).toHaveBeenCalledOnce();
			const warning = warnSpy.mock.calls[0]?.[0] as string;
			expect(warning).toContain(": plan, seats.");
			expect(warning).not.toContain("injected");
			expect(warning).not.toContain("secret_plan_value");
		});

		it("does not warn when AutoSend skipped nothing", async () => {
			const provider = await createProvider();
			fetchMock.mockResolvedValueOnce(
				new Response(JSON.stringify({ success: true, data: {} }), {
					status: 200,
				}),
			);

			await provider.identify("user@example.com", { plan: "pro" });

			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("falls back to first_name and last_name when the camel-case traits are empty", async () => {
			const provider = await createProvider();

			await provider.identify("user@example.com", {
				firstName: "",
				first_name: "Ada",
				lastName: "",
				last_name: "Lovelace",
			});

			expect(requestAt(0).body).toEqual({
				email: "user@example.com",
				firstName: "Ada",
				lastName: "Lovelace",
			});
		});

		it("sends an E.164 mobile or phone trait as the contact's mobile", async () => {
			const provider = await createProvider();

			await provider.identify("user@example.com", { phone: "+31612345678" });
			await provider.identify("user@example.com", {
				mobile: "06 1234 5678",
				phone: "+14155550123",
			});
			await provider.identify("user@example.com", { phone: "555-0123" });

			expect(requestAt(0).body).toEqual({
				email: "user@example.com",
				mobile: "+31612345678",
			});
			expect(requestAt(1).body).toEqual({
				email: "user@example.com",
				mobile: "+14155550123",
			});
			// Not E.164: AutoSend would reject the whole upsert.
			expect(requestAt(2).body).toEqual({ email: "user@example.com" });
		});

		it("does not send an email userId that differs from the email only in case", async () => {
			const provider = await createProvider();

			await provider.identify("Ada@Example.com", { email: "ada@example.com" });

			expect(requestAt(0).body).toEqual({ email: "ada@example.com" });
		});

		it("reads skipped property names followed by a full stop", async () => {
			const provider = await createProvider();
			fetchMock.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						success: true,
						message:
							"Contact updated. Invalid custom fields skipped: plan, seats.",
					}),
					{ status: 200 },
				),
			);

			await provider.identify("user@example.com", { plan: "x", seats: 1 });

			expect(warnSpy.mock.calls[0]?.[0]).toContain(": plan, seats.");
		});

		it("never adds the contact to a list", async () => {
			const provider = await createProvider();

			await provider.identify("user@example.com", { listIds: ["list-1"] });

			expect(requestAt(0).body).toEqual({
				email: "user@example.com",
			});
		});

		it("sends the project ID with an account key", async () => {
			const provider = await createProvider({
				apiKey: "ASA_account",
				projectId: "project-1",
				baseUrl: "https://autosend.test/v1/",
			});

			await provider.identify("user@example.com");

			const { url, init } = requestAt(0);
			expect(url).toBe("https://autosend.test/v1/contacts/email");
			expect(init.headers).toMatchObject({
				Authorization: "Bearer ASA_account",
				"x-project-id": "project-1",
			});
		});
	});

	describe("track", () => {
		it("sends the event name, the email and only the event's properties", async () => {
			const provider = await createProvider();

			await provider.track(
				{
					action: "order_completed",
					category: "conversion",
					sessionId: "session-1",
					timestamp: 1,
					properties: {
						order_total: 129.99,
						currency: "USD",
						is_first_purchase: true,
						items: [{ sku: "a" }],
					},
				},
				{
					user: {
						userId: "user-1",
						email: "jane@example.com",
						traits: { plan: "pro" },
					},
					page: { path: "/checkout" },
					utm: { source: "newsletter" },
				},
			);

			const { url, body } = requestAt(0);
			expect(url).toBe("https://api.autosend.com/v1/events/send");
			expect(body).toEqual({
				eventName: "order_completed",
				email: "jane@example.com",
				eventProperties: {
					order_total: 129.99,
					currency: "USD",
					is_first_purchase: true,
				},
			});
		});

		it("takes the email from an email userId on the context or the event", async () => {
			const provider = await createProvider();

			await provider.track(
				{ action: "a", category: "user", properties: {} },
				{ user: { userId: "context@example.com" } },
			);
			await provider.track({
				action: "b",
				category: "user",
				userId: "event@example.com",
				properties: {},
			});

			expect(requestAt(0).body).toEqual({
				eventName: "a",
				email: "context@example.com",
			});
			expect(requestAt(1).body).toEqual({
				eventName: "b",
				email: "event@example.com",
			});
		});

		it("skips an event without an email, even after identify()", async () => {
			const provider = await createProvider();
			await provider.identify("user@example.com");

			await provider.track(
				{ action: "a", category: "user", properties: {} },
				{ user: { userId: "user-1" } },
			);

			expect(fetchMock).toHaveBeenCalledOnce();
			expect(warnSpy.mock.calls[0]?.[0]).toContain(
				"current call's user context",
			);
		});

		it("logs AutoSend's status and error code, not the payload or message", async () => {
			const provider = await createProvider();
			fetchMock.mockResolvedValueOnce(
				failure(404, "EVENT_NOT_FOUND", "jane@example.com"),
			);

			await expect(
				provider.track(
					{
						action: "undeclared",
						category: "user",
						properties: { secret: "x" },
					},
					{ user: { email: "jane@example.com" } },
				),
			).resolves.toBeUndefined();

			expect(errorSpy).toHaveBeenCalledWith(
				"[AutoSend-Server] Failed to track event (HTTP 404 EVENT_NOT_FOUND)",
			);
		});

		it("logs a response without an error code by its status", async () => {
			const provider = await createProvider();
			fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 502 }));

			await provider.identify("user@example.com");

			expect(errorSpy).toHaveBeenCalledWith(
				"[AutoSend-Server] Failed to identify user (HTTP 502)",
			);
		});

		it("logs a network failure without throwing", async () => {
			const provider = await createProvider();
			fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

			await provider.track(
				{ action: "a", category: "user", properties: {} },
				{ user: { email: "jane@example.com" } },
			);

			expect(errorSpy).toHaveBeenCalledWith(
				"[AutoSend-Server] Failed to track event (TypeError)",
			);
		});

		it("gives up on a request after the timeout", async () => {
			const provider = await createProvider({ timeout: 10 });
			fetchMock.mockImplementationOnce(
				(_url: string, init: RequestInit) =>
					new Promise((_resolve, reject) => {
						init.signal?.addEventListener("abort", () =>
							reject(new DOMException("aborted", "AbortError")),
						);
					}),
			);

			await provider.track(
				{ action: "a", category: "user", properties: {} },
				{ user: { email: "jane@example.com" } },
			);

			expect(errorSpy).toHaveBeenCalledWith(
				"[AutoSend-Server] Failed to track event (timed out after 10ms)",
			);
		});
	});

	describe("onDeliveryFailure", () => {
		const event = { action: "signed_up", category: "user", properties: {} };
		const context = { user: { email: "jane@example.com" } };

		it.each([
			[
				"a rejected key",
				failure(401, "UNAUTHORIZED"),
				{ reason: "unauthorized", status: 401, code: "UNAUTHORIZED" },
			],
			[
				"a forbidden key",
				new Response("", { status: 403 }),
				{ reason: "unauthorized", status: 403 },
			],
			[
				"a rate limit",
				failure(429, "RATE_LIMIT_EXCEEDED"),
				{ reason: "rate_limited", status: 429, code: "RATE_LIMIT_EXCEEDED" },
			],
			[
				"an undeclared event",
				failure(404, "EVENT_NOT_FOUND", "jane@example.com"),
				{ reason: "rejected", status: 404, code: "EVENT_NOT_FOUND" },
			],
			[
				"a server error",
				new Response("<html>", { status: 502 }),
				{ reason: "server_error", status: 502 },
			],
		])(
			"reports %s once, without logging",
			async (_name, response, expected) => {
				const onDeliveryFailure = vi.fn();
				const provider = await createProvider({ onDeliveryFailure });
				fetchMock.mockResolvedValueOnce(response);

				await provider.track(event, context);

				expect(onDeliveryFailure).toHaveBeenCalledTimes(1);
				expect(onDeliveryFailure.mock.calls[0]?.[0]).toEqual({
					operation: "track",
					...expected,
				});
				expect(errorSpy).not.toHaveBeenCalled();
			},
		);

		it("reports a network error once", async () => {
			const onDeliveryFailure = vi.fn();
			const provider = await createProvider({ onDeliveryFailure });
			fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

			await provider.identify("user@example.com", { plan: "pro" });

			expect(onDeliveryFailure).toHaveBeenCalledTimes(1);
			expect(onDeliveryFailure.mock.calls[0]?.[0]).toEqual({
				operation: "identify",
				reason: "network_error",
			});
			expect(errorSpy).not.toHaveBeenCalled();
		});

		it("reports a timeout once", async () => {
			const onDeliveryFailure = vi.fn();
			const provider = await createProvider({ onDeliveryFailure, timeout: 10 });
			fetchMock.mockImplementationOnce(
				(_url: string, init: RequestInit) =>
					new Promise((_resolve, reject) => {
						init.signal?.addEventListener("abort", () =>
							reject(new DOMException("aborted", "AbortError")),
						);
					}),
			);

			await provider.track(event, context);

			expect(onDeliveryFailure).toHaveBeenCalledTimes(1);
			expect(onDeliveryFailure.mock.calls[0]?.[0]).toEqual({
				operation: "track",
				reason: "timeout",
			});
		});

		it("is never called when AutoSend accepts the request", async () => {
			const onDeliveryFailure = vi.fn();
			const provider = await createProvider({ onDeliveryFailure });
			fetchMock.mockResolvedValueOnce(
				new Response("not json", { status: 200 }),
			);

			await provider.identify("user@example.com", { plan: "pro" });
			await provider.track(event, context);

			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(onDeliveryFailure).not.toHaveBeenCalled();
		});

		it("is not called when nothing is sent", async () => {
			const onDeliveryFailure = vi.fn();
			const provider = await createProvider({ onDeliveryFailure });

			await provider.identify("user-1");
			await provider.track(event, { user: { userId: "user-1" } });

			expect(fetchMock).not.toHaveBeenCalled();
			expect(onDeliveryFailure).not.toHaveBeenCalled();
		});

		it("ignores a handler that throws", async () => {
			const provider = await createProvider({
				onDeliveryFailure: () => {
					throw new Error("handler failed");
				},
			});
			fetchMock.mockResolvedValueOnce(failure(401, "UNAUTHORIZED"));

			await expect(provider.track(event, context)).resolves.toBeUndefined();
		});

		it("ignores a handler that rejects", async () => {
			const unhandled = vi.fn();
			process.on("unhandledRejection", unhandled);
			try {
				const provider = await createProvider({
					onDeliveryFailure: async () => {
						throw new Error("handler failed");
					},
				});
				fetchMock.mockResolvedValueOnce(failure(429, "RATE_LIMIT_EXCEEDED"));

				await expect(provider.track(event, context)).resolves.toBeUndefined();
				await new Promise((resolve) => setTimeout(resolve, 0));

				expect(unhandled).not.toHaveBeenCalled();
			} finally {
				process.off("unhandledRejection", unhandled);
			}
		});
	});

	it("sends nothing for page views", async () => {
		const provider = await createProvider();

		await provider.pageView(
			{ path: "/" },
			{ user: { email: "a@example.com" } },
		);

		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("ignores calls after shutdown until initialized again", async () => {
		const provider = await createProvider();
		await provider.shutdown();

		await provider.identify("user@example.com");
		expect(fetchMock).not.toHaveBeenCalled();

		await provider.initialize();
		await provider.identify("user@example.com");
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("receives events from server analytics", async () => {
		const events = defineEvents({
			orderCompleted: {
				name: "order_completed",
				category: "conversion",
				properties: typed<{ order_total: number }>(),
			},
		});
		const provider = await createProvider();
		const analytics = createServerAnalytics({ events, providers: [provider] });

		await analytics.track(
			"order_completed",
			{ order_total: 42 },
			{ user: { email: "jane@example.com" } },
		);

		expect(requestAt(0).body).toEqual({
			eventName: "order_completed",
			email: "jane@example.com",
			eventProperties: { order_total: 42 },
		});
	});
});
