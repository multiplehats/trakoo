---
"trakoo": patch
---

`AutoSendServerProvider` takes an optional `onDeliveryFailure` handler. It is called once for each request AutoSend does not accept, in place of the log, with `{ operation, reason, status?, code? }`. `operation` is `identify` or `track`, and `reason` is `unauthorized`, `rate_limited`, `rejected`, `server_error`, `timeout` or `network_error`. It never receives the API key or the payload, and a handler that throws or rejects is ignored. Without a handler, failures are logged as before.
