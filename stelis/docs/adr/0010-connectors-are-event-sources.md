# Connectors are event sources

A connector imports activity from an external app as typed Events in the Log. Its trigger
factory returns an Event definition with connection and subscription metadata, so a Handler
or Workflow uses the same reaction model as every other Event. The config loader finds these
definitions, registers their Event names, and rejects missing connections or ambiguous
subscription identities.

Each imported item gets a receipt Stream. The connector appends the source Event with
`expectedVersion: 0`, making the Event itself the durable receipt. History checkpoints use
separate Streams and advance only after a fixed interval has been scanned. Live delivery
does not move a checkpoint. A repeated scan is safe because the receipt append rejects an
item already in the Log.

Connection and subscription IDs are persistent identities. One Connection owns one client
and can feed several source subscriptions. A subscription shared by several reactions is
imported once and fans out through the Bus after its Event commits.

Connectors start after the Workflow Router and stop before it. Trigger construction does no
network work and does not resolve credentials. Provider SDKs live behind provider-specific,
Node-only exports and optional peer dependencies.

## Consequences

- Import success and Workflow completion are separate facts. Restarting does not retry an
  interrupted Workflow.
- Receipts provide append-once ingestion per subscription. They do not provide exactly-once
  outbound sends.
- A filter change under a stable subscription ID affects future scans. It does not erase
  receipts or replay earlier history.
- Providers with incomplete history APIs must document the gap. Discord cannot enumerate
  every DM conversation, so a new sender first seen while the app is offline may be missed.
