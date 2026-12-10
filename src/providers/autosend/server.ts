import type { BaseEvent, EventContext } from "@/core/events/types.js";
import { BaseAnalyticsProvider } from "@/providers/base.provider.js";

/** A value AutoSend stores in a contact or event property. */
type PropertyValue = string | number | boolean;

/**
 * Why a request to AutoSend failed:
 * - `unauthorized`: HTTP 401 or 403, a wrong, revoked or out-of-scope key.
 * - `rate_limited`: HTTP 429.
 * - `rejected`: any other 4xx, such as an event or property not declared in
 *   the project. `code` names AutoSend's error.
 * - `server_error`: HTTP 5xx, or any other unsuccessful status.
 * - `timeout`: no response within `timeout`.
 * - `network_error`: the request never produced a response.
 */
export type AutoSendDeliveryFailureReason =
	| "unauthorized"
	| "rate_limited"
	| "rejected"
	| "server_error"
	| "timeout"
	| "network_error";

/** A failed delivery. It never carries the API key, the contact or the event. */
export interface AutoSendDeliveryFailure {
	/** The call that failed: `identify` upserts a contact, `track` sends an event. */
	readonly operation: "identify" | "track";
	readonly reason: AutoSendDeliveryFailureReason;
	/** HTTP status. Absent for `timeout` and `network_error`. */
	readonly status?: number;
	/** AutoSend's error code, such as `EVENT_NOT_FOUND`, when it sent one. */
	readonly code?: string;
}

export type AutoSendDeliveryFailureHandler = (
	failure: AutoSendDeliveryFailure,
) => void | Promise<void>;

/** Configuration for the AutoSend server provider. */
export interface AutoSendServerConfig {
	/**
	 * An AutoSend API key. A project key (`AS_…`) is scoped to one project;
	 * an account key (`ASA_…`) also needs `projectId`. Keep it server-side.
	 */
	apiKey: string;
	/**
	 * The project an account key (`ASA_…`) acts on, sent as `x-project-id`.
	 * Not needed with a project key.
	 */
	projectId?: string;
	/**
	 * AutoSend API base URL.
	 * @default "https://api.autosend.com/v1"
	 */
	baseUrl?: string;
	/**
	 * Request timeout in milliseconds. A request that fails or times out is
	 * logged and not retried.
	 * @default 5000
	 */
	timeout?: number;
	/** Enable debug logging. */
	debug?: boolean;
	/** Enable/disable the provider. */
	enabled?: boolean;
	/**
	 * Called once for each request AutoSend does not accept. Without a handler
	 * the failure is logged. A handler that throws or rejects is ignored, so a
	 * failed delivery never fails the tracked call.
	 */
	onDeliveryFailure?: AutoSendDeliveryFailureHandler;
}

const AUTOSEND_API_BASE = "https://api.autosend.com/v1";
const DEFAULT_TIMEOUT = 5000;

/** An E.164 phone number, the only form AutoSend's `mobile` field takes. */
const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * Contact fields AutoSend reserves: they cannot be contact properties.
 * `firstName`, `lastName` and `userId` are sent as the contact's own fields.
 */
const RESERVED_CONTACT_FIELDS = new Set([
	"firstName",
	"first_name",
	"lastName",
	"last_name",
	"email",
	"mobile",
	"phone",
	"unsubscribed",
	"unsubscribe",
	"unsubscribe_groups",
	"unsubscribe_preferences",
	"userId",
	"externalId",
	"createdAt",
	"updatedAt",
	"contactLists",
	"address",
	"address_line_1",
	"address_line_2",
	"city",
	"state",
	"zip",
	"country",
]);

/**
 * AutoSend server provider. `identify()` upserts a contact and `track()`
 * sends an event that can start AutoSend automations. AutoSend has no page
 * views or revenue, so `pageView()` does nothing and revenue is not sent.
 */
export class AutoSendServerProvider extends BaseAnalyticsProvider {
	name = "AutoSend-Server";
	private initialized = false;
	private config: AutoSendServerConfig;

	constructor(config: AutoSendServerConfig) {
		super({ debug: config.debug, enabled: config.enabled });
		this.config = config;
	}

	async initialize(): Promise<void> {
		if (!this.isEnabled()) return;
		if (this.initialized) return;

		const { apiKey, projectId } = this.config;
		if (!apiKey || typeof apiKey !== "string") {
			throw new Error("AutoSend requires an apiKey");
		}
		if (apiKey.startsWith("ASA_")) {
			if (!projectId || typeof projectId !== "string") {
				throw new Error(
					"AutoSend requires a projectId with an account API key (ASA_). Use a project API key (AS_) or pass projectId.",
				);
			}
		} else if (!apiKey.startsWith("AS_")) {
			console.warn(
				"[AutoSend-Server] API key should start with 'AS_' (project key) or 'ASA_' (account key). Double check your configuration.",
			);
		}

		this.initialized = true;
		this.log("Initialized successfully");
	}

	/**
	 * Creates or updates the AutoSend contact with this email. The email is
	 * the `email` trait, or `userId` when it is an email address; without one
	 * the call is skipped. Traits become contact properties.
	 */
	async identify(
		userId: string,
		traits?: Record<string, unknown>,
	): Promise<void> {
		if (!this.isEnabled() || !this.initialized) return;

		const email =
			typeof traits?.email === "string" && traits.email.includes("@")
				? traits.email
				: userId;
		if (!email?.includes("@")) {
			console.warn(
				"[AutoSend-Server] Skipping identify - AutoSend contacts require an email address. Pass it as the email trait.",
			);
			return;
		}

		const firstName =
			nonEmptyString(traits?.firstName) ?? nonEmptyString(traits?.first_name);
		const lastName =
			nonEmptyString(traits?.lastName) ?? nonEmptyString(traits?.last_name);
		// AutoSend's mobile field takes only an E.164 number (+31612345678);
		// any other value would fail the whole upsert, so it is left out.
		const mobile = [traits?.mobile, traits?.phone]
			.map(nonEmptyString)
			.find((value) => value !== undefined && E164.test(value));
		const contactProperties = toProperties(
			traits ?? {},
			RESERVED_CONTACT_FIELDS,
		);

		const body = {
			email,
			// An email userId is the contact's email, not an application user ID.
			// AutoSend stores emails in lower case.
			...(userId && userId.toLowerCase() !== email.toLowerCase() && { userId }),
			...(firstName && { firstName }),
			...(lastName && { lastName }),
			...(mobile && { mobile }),
			...(Object.keys(contactProperties).length > 0 && { contactProperties }),
		};

		const response = await this.send("/contacts/email", body, "identify");
		if (!response) return;

		// AutoSend accepts the contact but skips each property that is not
		// declared in the project, or whose value does not match its type.
		const skipped = skippedProperties(response.body, contactProperties);
		if (skipped.length > 0) {
			console.warn(
				`[AutoSend-Server] AutoSend skipped contact properties that are not declared in the project or whose value does not match their type: ${skipped.join(", ")}. Create them as contact properties in AutoSend.`,
			);
		}
		this.log("Identified user");
	}

	/**
	 * Sends the event to AutoSend as `eventName`, with the event's own
	 * properties as `eventProperties`. AutoSend accepts only events, and
	 * properties, declared in the project, and creates the contact when the
	 * email is new.
	 */
	async track(event: BaseEvent, context?: EventContext): Promise<void> {
		if (!this.isEnabled() || !this.initialized) return;

		// Server providers use only identity supplied on the current call.
		const email = [
			context?.user?.email,
			context?.user?.userId,
			event.userId,
		].find((candidate) => candidate?.includes("@"));
		if (!email) {
			console.warn(
				"[AutoSend-Server] Skipping event - AutoSend requires the contact's email address. " +
					"Provide it in the current call's user context or as an event userId; calling identify() earlier does not set event identity.",
			);
			return;
		}

		const eventProperties = toProperties(event.properties ?? {});
		const body = {
			eventName: event.action,
			email,
			...(Object.keys(eventProperties).length > 0 && { eventProperties }),
		};

		if (await this.send("/events/send", body, "track")) {
			this.log("Tracked event");
		}
	}

	/** AutoSend has no page views; route `pageView` to another provider. */
	async pageView(
		_properties?: Record<string, unknown>,
		_context?: EventContext,
	): Promise<void> {
		if (!this.isEnabled() || !this.initialized) return;

		this.log("Skipping pageView - AutoSend has no page views");
	}

	async reset(): Promise<void> {
		if (!this.isEnabled() || !this.initialized) return;

		this.log("Reset called; server provider has no retained identity");
	}

	async shutdown(): Promise<void> {
		// Each call is sent and awaited on its own; there is nothing to flush.
		this.initialized = false;
		this.log("Shutdown complete");
	}

	/**
	 * Posts `body` to AutoSend and returns the parsed response body when it
	 * was accepted, or `undefined`. A failure is logged with its HTTP status
	 * and AutoSend error code, never the payload or the response message,
	 * and is not thrown.
	 */
	private async send(
		path: string,
		body: Record<string, unknown>,
		operation: AutoSendDeliveryFailure["operation"],
	): Promise<{ body: unknown } | undefined> {
		const controller = new AbortController();
		const timeout = this.config.timeout ?? DEFAULT_TIMEOUT;
		const timeoutId = setTimeout(() => controller.abort(), timeout);
		const baseUrl = (this.config.baseUrl ?? AUTOSEND_API_BASE).replace(
			/\/+$/,
			"",
		);

		try {
			const response = await fetch(`${baseUrl}${path}`, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${this.config.apiKey}`,
					"Content-Type": "application/json",
					...(this.config.projectId && {
						"x-project-id": this.config.projectId,
					}),
				},
				body: JSON.stringify(body),
				signal: controller.signal,
			});
			if (response.ok) {
				return { body: await response.json().catch(() => undefined) };
			}

			const code = await errorCode(response);
			this.reportFailure(
				{
					operation,
					reason: statusReason(response.status),
					status: response.status,
					...(code && { code }),
				},
				code ? `HTTP ${response.status} ${code}` : `HTTP ${response.status}`,
			);
			return undefined;
		} catch (error) {
			const timedOut = controller.signal.aborted;
			this.reportFailure(
				{ operation, reason: timedOut ? "timeout" : "network_error" },
				timedOut ? `timed out after ${timeout}ms` : this.getErrorClass(error),
			);
			return undefined;
		} finally {
			clearTimeout(timeoutId);
		}
	}

	/**
	 * Hands a failed delivery to `onDeliveryFailure`, or logs it without the
	 * event, its user, or AutoSend's message when no handler is set.
	 */
	private reportFailure(
		failure: AutoSendDeliveryFailure,
		detail: string,
	): void {
		const handler = this.config.onDeliveryFailure;
		if (!handler) {
			const action =
				failure.operation === "identify" ? "identify user" : "track event";
			console.error(`[${this.name}] Failed to ${action} (${detail})`);
			return;
		}
		try {
			// An async handler that rejects must not become an unhandled rejection.
			Promise.resolve(handler(failure)).catch(() => {});
		} catch {
			// Reporting must not change the outcome of a tracked call.
		}
	}
}

function statusReason(status: number): AutoSendDeliveryFailureReason {
	if (status === 401 || status === 403) return "unauthorized";
	if (status === 429) return "rate_limited";
	if (status >= 400 && status < 500) return "rejected";
	return "server_error";
}

/**
 * AutoSend's error code from a failed response, such as `EVENT_NOT_FOUND`,
 * or `undefined`. Only an upper-case code is returned, so nothing the
 * request carried can reach the log.
 */
async function errorCode(response: Response): Promise<string | undefined> {
	try {
		const body: unknown = await response.json();
		const error =
			body && typeof body === "object" ? Reflect.get(body, "error") : undefined;
		const code =
			error && typeof error === "object"
				? Reflect.get(error, "code")
				: undefined;
		return typeof code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)
			? code
			: undefined;
	} catch {
		return undefined;
	}
}

/**
 * The contact properties AutoSend reports it skipped, from the message of
 * an accepted upsert ("… Invalid custom fields skipped: plan, seats").
 * Only names that were sent are returned, so nothing else in the response
 * can reach the log.
 */
function skippedProperties(
	body: unknown,
	sent: Record<string, unknown>,
): string[] {
	const message =
		body && typeof body === "object" ? Reflect.get(body, "message") : undefined;
	if (typeof message !== "string") return [];
	const match = /skipped:\s*(.+)$/i.exec(message);
	if (!match?.[1]) return [];
	return match[1]
		.split(",")
		.map((name) => name.trim().replace(/\.$/, ""))
		.filter((name) => Object.hasOwn(sent, name));
}

/**
 * The entries AutoSend can store: strings, finite numbers, booleans and
 * dates (as ISO strings). Empty strings are dropped too, as AutoSend reads
 * them as "clear this value"; so are names in `reserved`.
 */
function toProperties(
	values: Record<string, unknown>,
	reserved?: ReadonlySet<string>,
): Record<string, PropertyValue> {
	const properties: Record<string, PropertyValue> = {};
	for (const [key, value] of Object.entries(values)) {
		if (reserved?.has(key)) continue;
		if (
			(typeof value === "string" && value !== "") ||
			typeof value === "boolean" ||
			(typeof value === "number" && Number.isFinite(value))
		) {
			properties[key] = value;
		} else if (value instanceof Date && !Number.isNaN(value.getTime())) {
			properties[key] = value.toISOString();
		}
	}
	return properties;
}

function nonEmptyString(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}
