---
"trakoo": minor
---

Add AutoSend to `trakoo/providers/server`. It needs no SDK and calls AutoSend's API with `fetch`.

- `AutoSendServerProvider({ apiKey, projectId?, baseUrl?, timeout? })` sends events and contacts to AutoSend so they can start email automations.
  - `track()` sends the event name, the contact's email and the event's own scalar properties to `POST /events/send`. AutoSend accepts only events and properties declared in the project.
  - `identify()` upserts the contact by email. `firstName` and `lastName` become the contact's name, and other scalar traits become contact properties. It never adds the contact to a list. When AutoSend skips properties that are not declared, or whose value has the wrong type, the provider warns with their names.
  - `pageView()` sends nothing, and revenue is not supported.
  - Failures are logged with their HTTP status and AutoSend error code, never with the payload, and are not thrown.
- `verifyAutoSendWebhook({ body, headers, secret, tolerance? })` verifies an AutoSend webhook. It checks the HMAC-SHA256 signature over the raw body with Web Crypto and checks the delivery timestamp. It returns the event typed by its `type`, covering all 14 AutoSend event types, and throws `AutoSendWebhookError` with a `code` when the delivery fails verification.
