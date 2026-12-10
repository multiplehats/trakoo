/**
 * Verifies AutoSend webhook deliveries and types their events.
 *
 * AutoSend signs the raw request body with HMAC-SHA256, keyed with the
 * webhook's signing secret, and sends the hex digest in `X-Webhook-Signature`.
 * Verification uses Web Crypto, so it runs in Node, Bun, Deno and edge
 * runtimes alike.
 */

/** The recipient or sender of an email, as AutoSend reports it. */
export interface AutoSendWebhookAddress {
	email: string;
	name?: string;
}

/** Fields every outbound email event carries. */
export interface AutoSendWebhookEmailData {
	emailId: string;
	from?: AutoSendWebhookAddress;
	to?: AutoSendWebhookAddress;
	subject?: string;
	/** `true` for a test send. */
	test?: boolean;
	campaignId?: string;
	templateId?: string;
	workflowAutomationId?: string;
	batchId?: string;
	[key: string]: unknown;
}

/**
 * Fields of an unsubscribe or resubscribe event. These carry no sender,
 * recipient or subject, and `emailId` only when an email caused them.
 */
export interface AutoSendWebhookSubscriptionData {
	emailId?: string;
	/** The unsubscribe group, for the group events. */
	unsubscribeGroupId?: string;
	campaignId?: string;
	templateId?: string;
	workflowAutomationId?: string;
	[key: string]: unknown;
}

/** An attachment of an inbound email. */
export interface AutoSendWebhookAttachment {
	attachmentId?: string;
	attachmentIndex?: number;
	filename?: string;
	contentType?: string;
	size?: number;
	[key: string]: unknown;
}

/** Fields of an `email.received` (inbound email) event. */
export interface AutoSendWebhookInboundEmailData {
	inboundEmailId: string;
	from?: AutoSendWebhookAddress;
	to?: AutoSendWebhookAddress[];
	cc?: AutoSendWebhookAddress[];
	subject?: string;
	attachments?: AutoSendWebhookAttachment[];
	spamVerdict?: string;
	virusVerdict?: string;
	receivedAt?: string;
	threadId?: string;
	inReplyToEmailActivityId?: string;
	inReplyToInboundEmailId?: string;
	[key: string]: unknown;
}

/** Fields of a contact event. */
export interface AutoSendWebhookContactData {
	contactId: string;
	email?: string;
	firstName?: string;
	lastName?: string;
	userId?: string;
	/** When the contact was created, as an ISO 8601 string. */
	createdAt?: string;
	/** When the contact was last updated, as an ISO 8601 string. */
	updatedAt?: string;
	name?: string;
	[key: string]: unknown;
}

/** The data each AutoSend webhook event type carries. */
export interface AutoSendWebhookEventMap {
	"email.sent": AutoSendWebhookEmailData;
	"email.delivered": AutoSendWebhookEmailData;
	"email.deferred": AutoSendWebhookEmailData & {
		delayType?: string;
		delayReason?: string;
		expirationTime?: string;
	};
	"email.bounced": AutoSendWebhookEmailData & {
		bounceType?: "Permanent" | "Transient" | (string & {});
		bounceSubType?: string;
		reason?: string;
	};
	"email.opened": AutoSendWebhookEmailData;
	"email.clicked": AutoSendWebhookEmailData & {
		clickedUrl?: string;
	};
	"email.spam_reported": AutoSendWebhookEmailData & {
		complaintType?: "abuse" | "fraud" | "virus" | "other" | (string & {});
	};
	"email.unsubscribed": AutoSendWebhookSubscriptionData;
	"email.group_unsubscribed": AutoSendWebhookSubscriptionData;
	"email.group_resubscribed": AutoSendWebhookSubscriptionData;
	"contact.created": AutoSendWebhookContactData;
	"contact.updated": AutoSendWebhookContactData & {
		changedFields?: string[];
	};
	"contact.deleted": AutoSendWebhookContactData;
	"email.received": AutoSendWebhookInboundEmailData;
}

/** An AutoSend webhook event type, such as `email.opened`. */
export type AutoSendWebhookEventType = keyof AutoSendWebhookEventMap;

/**
 * A verified AutoSend webhook delivery, discriminated by `type`.
 *
 * Verification accepts any `type`, so an event type AutoSend adds after
 * this release also arrives here: give a `switch` on `type` a `default`.
 */
export type AutoSendWebhookEvent = {
	[Type in AutoSendWebhookEventType]: {
		type: Type;
		/**
		 * When AutoSend sent this delivery attempt, as an ISO 8601 string. A
		 * retry carries a new value, so it is not when the event happened:
		 * read the event's own times in `data`.
		 */
		createdAt: string;
		data: AutoSendWebhookEventMap[Type];
		/**
		 * `X-Webhook-Delivery-Id`: the same across retries of one delivery,
		 * so use it to process each delivery once. A retry's body differs
		 * (its `createdAt` changes), so do not deduplicate on the body. Not
		 * covered by the signature.
		 */
		deliveryId?: string;
		/** `X-Webhook-Timestamp`, in epoch milliseconds. */
		timestamp: number;
	};
}[AutoSendWebhookEventType];

/** Why a webhook delivery was rejected. */
export type AutoSendWebhookErrorCode =
	| "missing_secret"
	| "missing_signature"
	| "invalid_signature"
	| "missing_timestamp"
	| "stale_timestamp"
	| "invalid_payload";

/** A webhook delivery that failed verification. Respond with a 4xx. */
export class AutoSendWebhookError extends Error {
	readonly code: AutoSendWebhookErrorCode;

	constructor(code: AutoSendWebhookErrorCode, message: string) {
		super(message);
		this.name = "AutoSendWebhookError";
		this.code = code;
	}
}

type HeaderSource =
	| Headers
	| Record<string, string | string[] | undefined | null>;

/** Options for `verifyAutoSendWebhook`. */
export interface VerifyAutoSendWebhookOptions {
	/**
	 * The raw request body, exactly as received. A body parsed and
	 * re-serialized does not match the signature.
	 */
	body: string | Uint8Array | ArrayBuffer;
	/** The request headers: a `Headers` object or a Node header record. */
	headers: HeaderSource;
	/** The webhook's signing secret from AutoSend. */
	secret: string;
	/**
	 * How old a delivery's `X-Webhook-Timestamp` may be, in milliseconds.
	 * @default 300000 (5 minutes)
	 */
	tolerance?: number;
	/** The current time in epoch milliseconds, for tests. */
	now?: number;
}

const DEFAULT_TOLERANCE = 5 * 60 * 1000;
/** How far ahead of this clock a delivery's timestamp may be. */
const CLOCK_SKEW = 60 * 1000;

/**
 * Verifies an AutoSend webhook delivery and returns its event.
 *
 * Checks the `X-Webhook-Signature` HMAC over the raw body, in constant time,
 * and that `X-Webhook-Timestamp` is within `tolerance`. AutoSend signs only
 * the body, so the timestamp and delivery ID are not authenticated: make the
 * handler idempotent, keyed on `deliveryId` or the event's own IDs.
 *
 * @throws {AutoSendWebhookError} When the delivery fails verification.
 *
 * @example
 * ```ts
 * export async function POST(request: Request) {
 *   try {
 *     const event = await verifyAutoSendWebhook({
 *       body: await request.text(),
 *       headers: request.headers,
 *       secret: process.env.AUTOSEND_WEBHOOK_SECRET!,
 *     });
 *     if (event.type === "email.opened") {
 *       // event.data.emailId, event.data.to?.email …
 *     }
 *     return new Response(null, { status: 204 });
 *   } catch (error) {
 *     if (error instanceof AutoSendWebhookError) {
 *       return new Response(null, { status: 400 });
 *     }
 *     throw error;
 *   }
 * }
 * ```
 */
export async function verifyAutoSendWebhook(
	options: VerifyAutoSendWebhookOptions,
): Promise<AutoSendWebhookEvent> {
	const { tolerance = DEFAULT_TOLERANCE, now = Date.now() } = options;
	// A secret read from a file or an environment variable can carry a
	// trailing newline, which would fail every signature.
	const secret =
		typeof options.secret === "string" ? options.secret.trim() : "";
	if (!secret) {
		throw new AutoSendWebhookError(
			"missing_secret",
			"AutoSend webhook verification requires the webhook's signing secret",
		);
	}

	const signature = header(options.headers, "x-webhook-signature");
	if (!signature) {
		throw new AutoSendWebhookError(
			"missing_signature",
			"Missing X-Webhook-Signature header",
		);
	}

	const body = toBytes(options.body);
	const signatureBytes = fromHex(signature.trim());
	if (
		!signatureBytes ||
		!(await verifySignature(secret, body, signatureBytes))
	) {
		throw new AutoSendWebhookError(
			"invalid_signature",
			"AutoSend webhook signature does not match the body",
		);
	}

	const timestampHeader = header(options.headers, "x-webhook-timestamp");
	const timestamp = timestampHeader ? Number(timestampHeader) : Number.NaN;
	if (!Number.isFinite(timestamp)) {
		throw new AutoSendWebhookError(
			"missing_timestamp",
			"Missing or invalid X-Webhook-Timestamp header",
		);
	}
	if (now - timestamp > tolerance || timestamp - now > CLOCK_SKEW) {
		throw new AutoSendWebhookError(
			"stale_timestamp",
			"AutoSend webhook timestamp is outside the allowed tolerance",
		);
	}

	let payload: unknown;
	try {
		payload = JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new AutoSendWebhookError(
			"invalid_payload",
			"AutoSend webhook body is not JSON",
		);
	}
	if (
		!isRecord(payload) ||
		typeof payload.type !== "string" ||
		typeof payload.createdAt !== "string" ||
		!isRecord(payload.data)
	) {
		throw new AutoSendWebhookError(
			"invalid_payload",
			"AutoSend webhook body is not an AutoSend event",
		);
	}

	const deliveryId = header(options.headers, "x-webhook-delivery-id");
	return {
		type: payload.type,
		createdAt: payload.createdAt,
		data: payload.data,
		...(deliveryId && { deliveryId }),
		timestamp,
	} as AutoSendWebhookEvent;
}

async function verifySignature(
	secret: string,
	body: Uint8Array,
	signature: Uint8Array,
): Promise<boolean> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["verify"],
	);
	// HMAC verification compares the digests in constant time.
	return crypto.subtle.verify("HMAC", key, signature, body);
}

function header(headers: HeaderSource, name: string): string | undefined {
	if (typeof (headers as Headers).get === "function") {
		return (headers as Headers).get(name) ?? undefined;
	}
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== name) continue;
		const first = Array.isArray(value) ? value[0] : value;
		return first ?? undefined;
	}
	return undefined;
}

function toBytes(body: string | Uint8Array | ArrayBuffer): Uint8Array {
	if (typeof body === "string") return new TextEncoder().encode(body);
	return body instanceof Uint8Array ? body : new Uint8Array(body);
}

function fromHex(hex: string): Uint8Array | undefined {
	if (hex.length !== 64 || !/^[0-9a-fA-F]+$/.test(hex)) return undefined;
	const bytes = new Uint8Array(hex.length / 2);
	for (let index = 0; index < bytes.length; index++) {
		bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
	}
	return bytes;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
