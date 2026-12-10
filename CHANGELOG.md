# trakoo

## 2.7.0

### Minor Changes

- `AutoSendServerProvider` takes an optional `onDeliveryFailure` handler. It is called once for each request AutoSend does not accept, in place of the log, with `{ operation, reason, status?, code? }`. `operation` is `identify` or `track`, and `reason` is `unauthorized`, `rate_limited`, `rejected`, `server_error`, `timeout` or `network_error`. It never receives the API key or the payload, and a handler that throws or rejects is ignored. Without a handler, failures are logged as before. ([#66](https://github.com/multiplehats/trakoo/pull/66))

## 2.6.0

### Minor Changes

- Add AutoSend to `trakoo/providers/server`. It needs no SDK and calls AutoSend's API with `fetch`. ([#62](https://github.com/multiplehats/trakoo/pull/62))

  - `AutoSendServerProvider({ apiKey, projectId?, baseUrl?, timeout? })` sends events and contacts to AutoSend so they can start email automations.
    - `track()` sends the event name, the contact's email and the event's own scalar properties to `POST /events/send`. AutoSend accepts only events and properties declared in the project.
    - `identify()` upserts the contact by email. `firstName` and `lastName` become the contact's name, and other scalar traits become contact properties. It never adds the contact to a list. When AutoSend skips properties that are not declared, or whose value has the wrong type, the provider warns with their names.
    - `pageView()` sends nothing, and revenue is not supported.
    - Failures are logged with their HTTP status and AutoSend error code, never with the payload, and are not thrown.
  - `verifyAutoSendWebhook({ body, headers, secret, tolerance? })` verifies an AutoSend webhook. It checks the HMAC-SHA256 signature over the raw body with Web Crypto and checks the delivery timestamp. It returns the event typed by its `type`, covering all 14 AutoSend event types, and throws `AutoSendWebhookError` with a `code` when the delivery fails verification.

## 2.5.0

### Minor Changes

- Server analytics records revenue with `revenue(amount, properties?, { currency, id, userId, user, groups, occurredAt, context })`. The amount is in the currency's minor unit, as a non-negative safe integer. The options are optional: `currency` is three upper-case letters, `id` names the payment for providers that deduplicate by it, and `user` carries the payer's email as in `track()`. An invalid amount or option fails validation with `invalid_options`; properties that are not a plain object, or that include `currency`, fail with `invalid_properties`. Providers opt in by implementing the new optional `revenue` method; routing calls it `"revenue"`, and event filters do not apply to it. As in `track()`, a provider that fails is logged and the others still deliver. ([#57](https://github.com/multiplehats/trakoo/pull/57))

  - `@trakoo/openpanel`'s server provider sends OpenPanel's `revenue` event, with the amount as `__revenue`, the user as its profile, its groups per event, and `currency` as a property. A `deviceId` property links the revenue to the visitor's device.
  - `@trakoo/posthog`'s server provider captures a `revenue` event with `revenue`, `currency` and `revenue_id` properties and the groups as PostHog's `groups`, for PostHog's revenue analytics.
  - `@trakoo/bento`'s server provider tracks a `$purchase`, deduplicated by `id`, toward the subscriber's lifetime value; it skips revenue without an email, a currency or an `id`.

  `group()` now calls every provider even when one throws before returning a promise, then rethrows the first failure, as it already did for a rejected one.

## 2.4.0

### Minor Changes

- Server `identify()` takes the request it came from: `identify(userId, traits, { context })`, merged with `defaultContext` the way `track()` merges it, and handed to providers as a new optional third argument of `AnalyticsProvider.identify`. Providers are called with two arguments, as before, when there is no context. The proxy server passes the browser's IP and user agent with every identify it ingests. ([#54](https://github.com/multiplehats/trakoo/pull/54))

  `@trakoo/openpanel`'s server provider forwards `context.server` (falling back to `context.device`) on identify as the `openpanel-client-ip` and `user-agent` headers. OpenPanel sets a profile's country, city, OS and browser from the request that identifies it, so before this every server-identified profile was placed where the server runs, typically the US, with no browser. With request context, an identify without traits is now sent to place the profile.

  `@trakoo/better-auth` identifies users with the request's IP and user agent, honoring Better Auth's `advanced.ipAddress` settings as its events already do.

## 2.3.0

### Minor Changes

- Server analytics supports groups, such as the company or workspace a user acts for. `group(type, id, traits?, { userId? })` creates or updates a group and adds the user to it, and `track()`'s `groups` option attributes an event to its groups by type (`{ company: "acme" }`). Providers opt in by implementing the new optional `group` method; routing calls it `"group"`, and a provider routed with `pii: false` receives the group's traits without personal keys such as `name`. A group type or id that is not a non-empty string fails validation with `invalid_options`. ([#52](https://github.com/multiplehats/trakoo/pull/52))

  `@trakoo/openpanel`'s server provider upserts the OpenPanel group (named by its `name` trait, or its id), assigns the profile to it, and sends each event's group ids as OpenPanel's `groups`, without keeping any group on the shared client between requests.

## 2.2.0

### Minor Changes

- Server `track()` takes an `occurredAt` option, a `Date` or epoch milliseconds, for an event recorded after it happened, such as a backfill or a projection of stored records. Providers receive it as the event's timestamp: OpenPanel's `__timestamp`, PostHog's `timestamp` and Bento's event `date`. Without it the event is stamped with the time of the call, as before. An `occurredAt` that is neither a valid `Date` nor a number of milliseconds a `Date` can hold fails validation: `invalid_options` in argument three, `invalid_properties` in a propertyless event's argument two. ([#50](https://github.com/multiplehats/trakoo/pull/50))

## 2.1.0

### Minor Changes

- Provider routing takes `pii: false` to keep personal data from a provider. That provider never receives the `email`, `name`, `firstName`, `lastName` or `phone` traits in `identify()`, nor the email or those traits in an event's user context, while other providers still do. It works in both client and server analytics. ([#45](https://github.com/multiplehats/trakoo/pull/45))

  `defineEvents({ ...otherRegistry, ...events })` now type-checks: spreading a registry no longer carries its internal brand into the new registry's definitions, so packages can ship events for you to merge.

## 2.0.0

### Major Changes

- Move the SDK-backed providers into their own packages so installing one provider never involves another provider's SDK ([#43](https://github.com/multiplehats/trakoo/pull/43))

  Core declared every provider SDK as an optional peer. npm checks an optional peer whenever that package is already installed, so an OpenPanel user who had `posthog-node@4` for unrelated reasons could not install trakoo at all (`ERESOLVE ... peerOptional posthog-node@"^5.9.0"`). The PostHog config types re-exported from `trakoo/client` and `trakoo/server` also failed to resolve under `skipLibCheck: false` unless PostHog was installed.

  Core now declares no provider SDK. Install the adapter for each SDK-backed provider next to its SDK:

  | Provider       | Before                                                                                 | After                                                  |
  | -------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------ |
  | PostHog        | `trakoo/providers/client`, `trakoo/providers/server`, `trakoo/client`, `trakoo/server` | `@trakoo/posthog/client`, `@trakoo/posthog/server`     |
  | OpenPanel      | `trakoo/providers/client`, `trakoo/providers/server`                                   | `@trakoo/openpanel/client`, `@trakoo/openpanel/server` |
  | Bento (server) | `trakoo/providers/server`                                                              | `@trakoo/bento/server`                                 |
  | EmitKit        | `trakoo/providers/server`                                                              | `@trakoo/emitkit/server`                               |

  The provider config types moved with their providers: `PostHogClientConfig`, `PostHogConfig`, `PostHogOptions`, `OpenPanelClientConfig`, `OpenPanelServerConfig`, the OpenPanel delivery-failure types, `BentoServerConfig`, `BentoAnalyticsOptions` and `EmitKitServerConfig`. Bento's browser provider, Pirsch, Visitors and the proxy need no SDK and stay in `trakoo/providers/*`. `BaseAnalyticsProvider` is now also exported from the root `trakoo` entry.

### Patch Changes

- Pirsch's synthetic identify and session-reset hits now send the user agent `trakoo` instead of `stacksee-analytics`. ([#43](https://github.com/multiplehats/trakoo/pull/43))

## 1.2.1

### Patch Changes

- Ship the OpenPanel transport declarations again ([#40](https://github.com/multiplehats/trakoo/pull/40))

  `REQUEST_CONTEXT` was declared without an explicit type, which `isolatedDeclarations` rejects, so the declaration build dropped `providers/openpanel/transport.d.ts` from 1.2.0. `providers/client.d.ts` and `providers/server.d.ts` still imported it, so `OpenPanelDeliveryFailureHandler` resolved to an implicit `any` and an `onDeliveryFailure` callback failed to type-check under `noImplicitAny`.

  `vite build` exits 0 when the declaration plugin rejects a file, so `verify:package` now asserts that every relative import in the packed declarations resolves to a file that was actually emitted.

## 1.2.0

### Minor Changes

- Forward the caller's IP and user agent on OpenPanel server events ([#38](https://github.com/multiplehats/trakoo/pull/38))

  A server event carries the server's own IP and user agent, so OpenPanel attributed every one of them to the datacenter rather than to the caller, and geo and device were unusable. `OpenPanelServerProvider` now promotes `context.server.ip` and `context.server.userAgent` (falling back to `context.device`) to the `openpanel-client-ip` and `user-agent` headers OpenPanel resolves them from.

  Attribution is per event rather than per client, so a single long-lived provider stays correct across concurrent requests — OpenPanel's own server integrations build a client per request and mutate its headers, which a shared provider cannot do safely. The IP is sent as a header only; a `device.ip` passed in context is no longer stored as an event property.

## 1.1.0

### Minor Changes

- Report the full page URL from the browser adapter so campaign parameters survive. `BrowserAnalytics` built its page context from `window.location.pathname` alone, so the query string never left the browser and every `utm_source`/`utm_medium`/`utm_campaign` value was dropped before delivery — campaign traffic arrived in the dashboard as direct. The adapter now also populates the `url`, `search`, `host` and `protocol` fields that `EventContext["page"]` already declared, from a single `getPageContext()` snapshot shared by `initialize()` and `pageView()`. ([#37](https://github.com/multiplehats/trakoo/pull/37))

  `updateContext()` also merges the page snapshot instead of rebuilding it from `path`, `title` and `referrer`, which had silently discarded every other declared field. Without that, only the immediate `pageView()` call carried a URL — `track()` and `pageLeave()` read the stored context and still saw none. Partial page updates now merge rather than erase, and an empty `search` is kept as a real value so a URL with no query string cannot inherit the previous page's parameters.

  This reaches any provider that reports a URL. OpenPanel, Bento, EmitKit, Pirsch and the proxy all read `context.page.url` and fall back to `context.page.path`; until now that fallback was always taken. OpenPanel's `screenView()` consequently receives the full URL, which is what its own SDK sends when it tracks screen views itself, so its `__path` changes from a bare pathname to an absolute URL and its dashboard resolves the path and domain server-side. OpenPanel's `screenView()` also dedupes on the value it is handed, so two visits to one pathname under different query strings are now distinct: an app that calls `pageView()` when query parameters change — filters, pagination, tabs — emits one `screen_view` per change where it previously emitted one in total. Expect page-view counts on those routes to rise.

  Nothing new is collected — the query string was always present in the browser — but a site that puts sensitive values in query parameters now sends them to its analytics provider, so exclude those before they reach the URL.

- Report OpenPanel delivery failures instead of dropping them. OpenPanel's SDKs answer an HTTP 401 by returning `null` without throwing, retrying or logging, so a wrong client ID, a rotated secret or a browser origin the project does not allow stopped analytics silently. Both OpenPanel providers now accept `onDeliveryFailure` and log rejections when no handler is configured. The failure reports the reason, status, attempt count, envelope type and ingestion URL, never event properties, and delivery still resolves so a rejected event never becomes an application error. ([#34](https://github.com/multiplehats/trakoo/pull/34))

## 1.0.0

### Major Changes

- Publish provider SDKs as optional peer dependencies and load them only when ([`107774a`](https://github.com/multiplehats/trakoo/commit/107774af29a0b7de2d7a6ed7aa6bfa1db3c0cb6b))
  their provider initializes. Trakoo no longer auto-installs or bundles unused
  PostHog, OpenPanel, Bento, or EmitKit SDKs.

- Replace the proxy wire format with version 2. Proxy track events now carry raw ([`1fceb0b`](https://github.com/multiplehats/trakoo/commit/1fceb0b9ef13f30bfd971b0b432a70aa8b461055))
  registry input for server-side validation, and server identity must be derived
  with `resolveIdentity` instead of trusting browser claims.

- Replace type-asserted event collections with runtime `defineEvents()` registries based on Standard Schema. Add direct validator interoperability, validator-free `typed<T>()` events, propertyless events, inferred client/server factories, normalized validation failures, and validated provider outputs. Server `track()` calls now fail closed with the new `invalid_options` code when the options argument contains an unrecognized key, and Proxy replay no longer re-runs Standard Schema validators against already-validated client output. This removes the legacy event helper types and client singleton convenience API; see the [Standard Schema migration guide](https://trakoo.co/docs/guides/standard-schema-migration). ([#32](https://github.com/multiplehats/trakoo/pull/32))

### Minor Changes

- Add bounded proxy request parsing, batch limits, authorization and admission ([`8090859`](https://github.com/multiplehats/trakoo/commit/80908592dda143411a13ffbe929158c2b5245b32))
  hooks, and typed HTTP errors for malformed or rejected analytics requests.

### Patch Changes

- Initialize each PostHog browser provider with its own named SDK object, ([`133e341`](https://github.com/multiplehats/trakoo/commit/133e341cbf2cce7426cb53a2aeeef81f905386ee))
  isolating live configuration and identify, capture, and reset method dispatch
  while preserving PostHog's token- and `persistence_name`-based storage
  semantics.

- Attribute PostHog server page views to user identity supplied on the current ([`a5b579b`](https://github.com/multiplehats/trakoo/commit/a5b579b5554755fa6fe59c82d311d3c487123689))
  call instead of always recording them as anonymous.

- Retain proxy events until transport acceptance, serialize concurrent flushes, ([`e4e4a96`](https://github.com/multiplehats/trakoo/commit/e4e4a96f8086ba6d27a259c3f9359e1a0b48cb0f))
  bound batch latency from the first event, and await in-flight delivery during
  shutdown.

- Wait for asynchronous provider initialization before dispatching first-use ([`9504d75`](https://github.com/multiplehats/trakoo/commit/9504d759208e5a83f8ef302937b4caae1916a166))
  client and server analytics operations, and allow initialization retry after a
  transient failure.

- Treat regex metacharacters literally in provider event patterns while ([`5d4af5c`](https://github.com/multiplehats/trakoo/commit/5d4af5c7811080324b8a24c380bc742bc827cc72))
  preserving `*` as the only routing wildcard.

- Stop provider debug logs from serializing configuration, identity, event ([`b1d124a`](https://github.com/multiplehats/trakoo/commit/b1d124af539ecc96d08ce4c6581061549b402dc3))
  properties, context, and external SDK error objects.

- Snapshot browser identity, session, context, and timestamp when `track()` is ([`19f1819`](https://github.com/multiplehats/trakoo/commit/19f18197b41a5249a56ee2349977c915747fffc8))
  called so asynchronous initialization or validation cannot reattribute an event.

- Prevent Bento and EmitKit server providers from retaining one request's user ([`6772c8f`](https://github.com/multiplehats/trakoo/commit/6772c8f0c09e1e69277b2599aa7ef4e97db52965))
  identity for later events. Server events now use only identity supplied on the
  current call.

## 0.1.0

### Minor Changes

- Add OpenPanel client and server providers with event tracking, user identification, page views, and safe server-side identity isolation. ([#27](https://github.com/multiplehats/trakoo/pull/27))

### Patch Changes

- Preserve page-path metadata on OpenPanel client events tracked before a page view. ([#27](https://github.com/multiplehats/trakoo/pull/27))

## 0.14.5

### Patch Changes

- Add `default` export condition to all subpath exports so CJS resolvers (e.g. tsx, esbuild) can find them ([`f69b4ec`](https://github.com/multiplehats/trakoo/commit/f69b4ec79fc4c6211fbb8d8d522bbe68a45905f8))

## 0.14.4

### Patch Changes

- fix(pirsch): rewrite client provider to use CDN script injection ([`7fd6d17`](https://github.com/multiplehats/trakoo/commit/7fd6d17f7adcd3f022bf797e7d7064038610a6ba))

  The previous `PirschClientProvider` incorrectly used `pirsch-sdk` (a
  Node.js npm package) to instantiate a `PirschWebClient` class in the
  browser. This caused `TypeError: e is not a constructor` at runtime
  because the CJS class cannot be used in a browser bundle.

  The provider now follows the same pattern as `VisitorsClientProvider`:

  - Dynamically injects `https://api.pirsch.io/pa.js` into `<head>`
  - Waits for the `window.pirsch()` global function to become available
  - Tracks events via `pirsch(eventName, { meta: { ...properties } })`
  - Page views and page leave are handled automatically by pa.js

  `pirsch-sdk` has been removed as a dependency entirely.

## 0.14.3

### Patch Changes

- fix(pirsch): externalize pirsch-sdk from library build ([`3d9938f`](https://github.com/multiplehats/trakoo/commit/3d9938f49907f4d54da6a9b8bedaacd9d61dddb2))

  `pirsch-sdk` was not listed in `rollupOptions.external`, causing Vite to bundle it into an internal chunk (`web-D-ZwlgeQ.js`) and load it via a relative dynamic import. When consumers re-bundled the library (e.g. with Vite/Astro), the relative path broke and `PirschClientProvider.initialize()` failed with `Cannot destructure property 'Pirsch' of undefined`.

  `pirsch-sdk` and `pirsch-sdk/web` are now externalized so the consumer's bundler resolves them directly.

## 0.14.2

### Patch Changes

- Fix `VisitorsClientProvider` 429 Too Many Requests errors in production. ([`ef8cc4e`](https://github.com/multiplehats/trakoo/commit/ef8cc4e66990f36950267632e11af10e61d61b41))

  **Concurrent init race**: `initialize()` now coalesces concurrent calls onto a single in-flight Promise instead of checking a boolean flag that is only set after async work completes. Previously, two callers entering simultaneously each injected the script and triggered duplicate automatic page-view POSTs to `e.visitors.now/e`.

  **Identify deduplication**: `identify()` now skips the SDK call when the same user ID has already been sent in the current session. Calling `analytics.identify(user)` on every route change (a common Next.js layout pattern) no longer fires a network request on each navigation.

## 0.14.1

### Patch Changes

- Add `persist` option to `VisitorsClientProvider`. When `persist: true`, the `data-persist` attribute is set on the injected script tag, enabling the visitor cookie required for cross-session tracking and Stripe revenue attribution via `getVisitorId()`. ([`c4f43ca`](https://github.com/multiplehats/trakoo/commit/c4f43caf722e23d2ecf302c59a48f6dfe152bd67))

## 0.14.0

### Minor Changes

- Add `VisitorsClientProvider` for [visitors.now](https://visitors.now) analytics. ([`d3bb7e6`](https://github.com/multiplehats/trakoo/commit/d3bb7e615783b982f82c5277c53be2b87a72a1fb))

  - Dynamically loads `cdn.visitors.now/v.js` with your project token — no npm dependency required
  - Supports `track()`, `identify()`, `pageLeave()` (page views are handled automatically by the script)
  - `getVisitorId()` helper reads the `visitor` cookie for Stripe revenue attribution
  - Full E2E test suite (Playwright) and unit tests (vitest/jsdom) included

## 0.13.2

### Patch Changes

- Fix fire-and-forget pageView/identify causing AbortError on Vercel ([`3910b5a`](https://github.com/multiplehats/trakoo/commit/3910b5ac8aa4b0c5fdbe76fb23b6153b742fe95f))

  On Vercel (and other serverless platforms), when an API route returns its HTTP
  response, the Node.js process is frozen immediately. Any pending async work that
  wasn't awaited gets aborted with `DOMException [AbortError]: This operation was aborted`.

  The root cause was that `pageView` and `identify` were fire-and-forget at every
  layer of the stack:

  - `PirschServerProvider.pageView/identify` — called `this.request().catch()` without awaiting
  - `EmitKitServerProvider.pageView/identify` — called SDK methods with `.then().catch()` without awaiting
  - `BentoServerProvider.pageView/identify` — called SDK methods with `.catch()` without awaiting
  - `ServerAnalytics.pageView/identify` — did not await provider calls
  - `ingestProxyEvents` — did not await `analytics.pageView/identify`

  This meant that when the proxy handler returned `200 OK`, Vercel froze the process
  before the OAuth token fetch or API hit could complete, causing the abort.

  Fix: all `pageView` and `identify` methods now return `Promise<void>` and are
  properly awaited through the full call chain.

## 0.13.1

### Patch Changes

- Fix Pirsch server provider for full API compliance ([`95628d8`](https://github.com/multiplehats/trakoo/commit/95628d80448fb698854946506054c7bbb21785fc))

  - Fix `event_meta` to use string values only (API requirement)
  - Remove invalid fallback URLs in `buildHit()`
  - Add `disableBotFilter` config option
  - Add `non_interactive` event support
  - Mark synthetic events (`identify`, `reset`) as non-interactive

## 0.13.0

### Minor Changes

- Add flexible channel routing to EmitKit provider ([`f999368`](https://github.com/multiplehats/trakoo/commit/f999368550187429f9470164dadbd89850258823))

  Adds powerful channel routing capabilities to the EmitKit provider, allowing users to organize events across different EmitKit channels (similar to Slack channels) automatically.

  **New Features:**

  - **Default channel configuration**: Set a global default channel for all events (now defaults to `'general'` instead of `'analytics'`)
  - **Category-based channel mapping**: Automatically route events to specific channels based on their category using the new `categoryChannelMap` option
  - **Per-event channel override**: Override the channel for specific events using the `__emitkit_channel` property
  - **Priority-based resolution**: Clear 3-tier priority system ensures predictable channel routing

  **Channel Resolution Priority:**

  1. Event property `__emitkit_channel` (highest priority - per-event override)
  2. Category mapping via `categoryChannelMap` (category-based routing)
  3. Default `channelName` (fallback, defaults to `'general'`)

  **Example Usage:**

  ```typescript
  // Basic: Set a default channel
  const analytics = createServerAnalytics({
    providers: [
      new EmitKitServerProvider({
        apiKey: "emitkit_...",
        channelName: "app-events", // All events go here
      }),
    ],
  });

  // Advanced: Category-based routing
  const analytics = createServerAnalytics({
    providers: [
      new EmitKitServerProvider({
        apiKey: "emitkit_...",
        channelName: "general", // Fallback channel
        categoryChannelMap: {
          user: "user-activity", // All user events → user-activity
          engagement: "product-usage", // All engagement → product-usage
          error: "alerts", // All errors → alerts
          conversion: "revenue", // All conversions → revenue
        },
      }),
    ],
  });

  // Per-event override
  analytics.track("payment_processed", {
    amount: 100,
    currency: "USD",
    __emitkit_channel: "critical-payments", // Override to critical channel
  });
  ```

  **Benefits:**

  - Organize events like Slack channels for better team visibility
  - Automatic routing based on event categories (user, engagement, error, etc.)
  - Flexible per-event overrides for critical events
  - Works with both `track()` and `pageView()` methods

  **Breaking Changes:** None - fully backward compatible. The default channel changes from `'analytics'` to `'general'`, but this is a soft change that only affects new installations.

## 0.12.0

### Minor Changes

- Add event-level provider routing system ([`fa7278f`](https://github.com/multiplehats/trakoo/commit/fa7278f96e46eb6dd7ba361f4fa6293acefc57b4))

  Extends the existing provider routing system with event-level filtering, solving the "1-to-50 problem" where you need to route specific events to specific providers without excluding 49 other events.

  **New Features:**

  - **Event whitelisting**: Use the `events` option to specify which events should be tracked on a provider
  - **Event blacklisting**: Use the `excludeEvents` option to exclude specific events from a provider
  - **Event pattern matching**: Use the `eventPatterns` option with glob-style patterns (e.g., `newsletter_*`) for flexible event routing
  - **Combined routing**: Mix method routing (`methods`, `exclude`) with event routing for fine-grained control
  - **Full TypeScript support**: Method routing has full autocomplete and type safety
  - **Client & Server**: Works on both client-side and server-side analytics

  **Example Usage:**

  ```typescript
  const analytics = createServerAnalytics({
    providers: [
      // All events go to PostHog
      new PostHogServerProvider({ token: "xxx" }),

      // Only newsletter_signup goes to EmitKit
      {
        provider: new EmitKitServerProvider({ apiKey: "xxx" }),
        events: ["newsletter_signup"], // Just 1 event instead of excluding 49!
        methods: ["track"], // Optional: also skip identify/pageView
      },

      // Only newsletter events (using patterns)
      {
        provider: new CustomEmailProvider({ apiKey: "xxx" }),
        eventPatterns: ["newsletter_*"], // Matches newsletter_signup, newsletter_unsubscribe, etc.
      },

      // Everything except page views
      {
        provider: new BentoServerProvider({ siteUuid: "xxx" }),
        excludeEvents: ["page_view"],
      },
    ],
  });
  ```

  **Breaking Changes:** None - fully backward compatible with existing code.

  **Note:** Event names (`events`, `excludeEvents`, `eventPatterns`) currently accept any string. Future enhancement could add type safety based on the event map passed to `createServerAnalytics<TEventMap>()` or `createClientAnalytics<TEventMap>()`.

## 0.11.1

### Patch Changes

- Fix proxy provider queue flushing and add manual flush support ([`3b0c775`](https://github.com/multiplehats/trakoo/commit/3b0c7750f04f28d695f3f413e69391994f58a048))

  **Bug Fixes:**

  - **Fixed event loss in proxy provider**: Events were being lost when users triggered only 1-2 events because the flush timer wasn't resetting properly. The timer now resets with each new event, ensuring events are flushed after the configured interval from the last event.
  - **Reduced default batch interval**: Changed default `batchInterval` from 5000ms to 2000ms for better responsiveness and fewer lost events.

  **New Features:**

  - **Added `flush()` method**: New method on `BrowserAnalytics` and convenience export from client to manually flush all queued events to providers. This is particularly useful for ensuring critical events are sent before navigation or page unload.

  **Example Usage:**

  ```typescript
  // Ensure critical events are sent before navigation
  await analytics.track("purchase_completed", { orderId: "123" });
  await analytics.flush(); // Wait for confirmation
  window.location.href = "/thank-you";

  // Or use with beacon API for page unload
  await analytics.flush(true); // Uses beacon API for reliability
  ```

  **Technical Details:**

  - Added optional `flush(useBeacon?: boolean)` method to `AnalyticsProvider` interface
  - Proxy provider's `beforeunload` and `visibilitychange` listeners automatically call `flush(true)` with beacon API for reliable delivery during page transitions
  - All providers that implement batching can now be manually flushed

## 0.11.0

### Minor Changes

- feat: add EmitKit server provider ([`b4d5561`](https://github.com/multiplehats/trakoo/commit/b4d55618e362f8fd4b7f6e6e0275298c19bd7738))

  Adds support for EmitKit as a server-side analytics provider. EmitKit is a notification and event tracking service that allows you to send events to channels with rich metadata.

  **New Provider:**

  - `EmitKitServerProvider` - Server-side provider for EmitKit API

  **Features:**

  - User identification with alias support (email, username, custom identifiers)
  - Event tracking with configurable channels and rich metadata
  - Page view tracking
  - Auto-formatted event titles and category-based icons
  - Support for tags, notifications, and display modes
  - Rate limit handling

  **Configuration:**

  ```typescript
  import { EmitKitServerProvider } from "@stacksee/analytics/providers/server";

  const analytics = new ServerAnalytics({
    providers: [
      new EmitKitServerProvider({
        apiKey: "emitkit_xxxxx",
        channelName: "analytics",
        notify: true,
        displayAs: "notification",
      }),
    ],
  });
  ```

  **Note:** EmitKit is server-only. For client-side events, use the proxy pattern to forward events from the browser to your server endpoint.

## 0.10.0

### Minor Changes

- Add provider routing system for selective method control ([`e9af485`](https://github.com/multiplehats/trakoo/commit/e9af485523a433f946035661939370d389435bca))

  Introduces a new provider routing system that allows fine-grained control over which methods are called on specific providers. This enables scenarios like using Bento only for user identification and custom events while excluding page views to reduce noise.

  **New Features:**

  - **Selective method inclusion**: Use the `methods` option to specify which methods should be called on a provider
  - **Method exclusion**: Use the `exclude` option to prevent specific methods from being called
  - **Mixed provider configurations**: Combine simple providers with routed providers in the same setup
  - **Full TypeScript support**: Type-safe method names with autocomplete

  **Example Usage:**

  ```typescript
  const analytics = createClientAnalytics({
    providers: [
      // Simple form - gets all methods
      new PostHogClientProvider({ token: "xxx" }),

      // Exclude page views from Bento
      {
        provider: new BentoClientProvider({ siteUuid: "xxx" }),
        exclude: ["pageView"],
      },

      // CRM only needs identity data
      {
        provider: new CustomCRMProvider({ apiKey: "xxx" }),
        methods: ["identify"],
      },
    ],
  });
  ```

  **Breaking Changes:** None - fully backward compatible with existing code.

## 0.9.8

### Patch Changes

- refactor(proxy): improve type safety and context enrichment

  - **Type Definitions**: Added `ServerContext` interface with fields for `userAgent`, `ip`, `requestId`, and `timestamp`
  - **EventContext Extensions**: Extended `EventContext` with `server?: ServerContext` and added `ip?: string` to device context
  - **Proxy Server**: Reduced `any` type usage by 87.5% in proxy server implementation
  - **User-Agent Enrichment**: Automatically extract and add user-agent from request headers to server context
  - **IP Enrichment**: IP addresses now properly typed in device context (no type assertions needed)
  - **Context Merging**: Fixed type-safe merging of custom enrichContext with automatic server enrichment
  - **Tests**: Updated all proxy server tests to use proper types (removed all `as any` assertions)
  - **Backwards Compatible**: All changes maintain 100% API compatibility

  This improves type safety at the HTTP/JSON boundary while maintaining flexibility for server-side context enrichment.

## 0.9.7

### Patch Changes

- fix(pirsch): resolve network errors from invalid context data

  - Add validation for OAuth authentication requiring both clientId and clientSecret
  - Skip tracking events when IP or User-Agent is missing from context instead of using dummy values
  - Pirsch API rejects invalid/dummy data (like "0.0.0.0" or "unknown"), causing Network Errors
  - Add clear logging when events are skipped due to missing context
  - Update documentation with authentication options and context requirements

## 0.9.6

### Patch Changes

- fix(pirsch): add screen dimensions, viewport, language, and platform tracking

  - Added screen_width and screen_height mapping from client context
  - Added sec_ch_viewport_width for viewport width tracking
  - Added accept_language for language/locale tracking
  - Added sec_ch_ua_mobile and sec_ch_ua_platform for device type and OS tracking
  - Added timezone and browser to event metadata
  - Updated EventContext type to include screen, viewport, userAgent, language, and timezone fields

  This resolves the issue where screen data was showing as null in Pirsch analytics.

## 0.9.5

### Patch Changes

- Fix Pirsch provider tracking issues

  - **PirschServerProvider**: Extract real IP addresses and user-agents from proxy handler context instead of using hardcoded dummy values ("0.0.0.0" and "analytics-library"). Pirsch was rejecting hits with invalid IPs.
  - **PirschServerProvider**: Build full URLs (e.g., "https://example.com/pricing") instead of sending just paths ("/pricing"), as required by Pirsch SDK.
  - **PirschClientProvider**: Optimize page view tracking by passing properties as tags directly to `hit()` call instead of sending a separate event.

## 0.9.4

### Patch Changes

- Release version 0.9.1 ([`d7b9f69`](https://github.com/multiplehats/trakoo/commit/d7b9f69c4e23414ca6371c661a8df417af719fe2))

## 0.4.2

### Patch Changes

- Fix build configuration to properly handle Node.js modules by externalizing posthog dependencies ([`3fbd302`](https://github.com/multiplehats/trakoo/commit/3fbd30279e8b0fbde9ec26c3c25b98b6decb551e))

## 0.2.0

### Minor Changes

- Initial version ([`9ff5477`](https://github.com/multiplehats/trakoo/commit/9ff54778beb3a4b2e32e61619c6e4e7c467fb9cf))
