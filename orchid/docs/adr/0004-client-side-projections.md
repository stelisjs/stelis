# Projections run in the browser, not on the server

The server exposes the log as one generic SSE firehose (history from position zero,
then live). UIs, the bundled dashboard among them, build their state by folding that
stream with a pure reducer, `useProjection`, in the browser, and write back through one
generic schema-validated emit endpoint. There is no server-side projection registry, no
read-model tables, no state-diffing over the wire.

Chosen because it keeps the server dumb (two generic endpoints serve every UI ever
written), makes each UI's state exactly what that UI wants, and reuses the same
replay-then-live model as every other participant. The cost is that every page load
replays the full log, acceptable at dev-tool scale; a from-position cache is an additive
change if it ever isn't.

Future readers tempted to "fix" this by adding server read models: it was a deliberate
trade, not an omission.
