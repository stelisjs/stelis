# Discord plugin

`config.ts` contributes three events, three commands, send and import handlers, a fetch workflow,
and a message-listener workflow to the host app. Definitions live in `handlers/`
and `workflows/`; `config.ts` assembles them.

```ts
import discord from "stelisjs/plugins/discord";

export default {
  db: process.env.DATABASE_URL!,
  events: {},
  plugins: [discord],
};
```

Click the Stelis icon, open **Settings > Plugins > discord**, enter the **Bot token**,
and save. Saving appends `discord.SettingsChanged`, whose Zod schema defines the form.
Sending and fetching messages read the latest settings event for each operation. The
message listener starts on `stelis.Started` and `discord.SettingsChanged`. Saving
settings closes the previous connection and reconnects with the latest token, without
restarting Stelis. Changes during cleanup use only the latest settings. Enable **Message Content Intent** in the bot settings
in the Discord developer portal.

The token is masked in the form and omitted from settings API responses. Leave the field
blank when editing to retain the saved token in the next settings event. The token field is
[`secret("discord.token")`](../../REFERENCE.md#secret-references): the token is stored
through the host's `secretManager["discord.token"]` and the `discord.SettingsChanged` event
holds a reference. Without an entry that has a `set`, saving a token is refused.
A saved token takes precedence over `createDiscordPlugin({ token })` and the
`DISCORD_BOT_TOKEN` environment variable. Without a settings event, those sources remain
available.
When `stelis start` runs, `stelis.Started` triggers `discord.listenForMessages`.
The workflow records incoming DMs and server messages as `discord.MessageReceived`.
Messages from bots, including the connected bot itself, are included. The bot must be installed in the server and have access to
the channel. See Discord's [intents documentation](https://docs.discord.com/developers/events/gateway#gateway-intents).

Loading `config.ts` alone never connects. Without a token, startup warns and leaves
the listener disabled until a token is saved in Settings. With invalid credentials or disallowed intents, connection
failure marks the listener workflow as failed and releases its resources; Stelis stays
running. Message commands and message events do not include the token. For another token source, use
`createDiscordPlugin({ token: () => process.env.MY_DISCORD_TOKEN })` instead of the default export.

The bot needs access to the channel, `SEND_MESSAGES` to send, and `READ_MESSAGE_HISTORY`
to fetch history. Discord may return empty message content without the application's
`MESSAGE_CONTENT` privileged intent. See the [Discord message API](https://docs.discord.com/developers/resources/message).

## Send and receive

```ts
import { send } from "stelisjs";
import { SendMessage, FetchMessages } from "stelisjs/plugins/discord/commands";

await send(
  SendMessage.create({
    channelId: "123456789012345678",
    content: "Dinner is ready.",
  }),
  { await: true },
);

await send(
  FetchMessages.create({
    channelId: "123456789012345678",
    limit: 100,
  }),
  { await: true },
);
```

`discord.SendMessage` accepts `channelId`, `content` of 1–2000 characters, and an
optional `replyTo` message ID. It records `discord.MessageSent` after Discord
accepts the message. Mentions do not ping users, roles, or everyone.

`discord.FetchMessages` accepts `channelId`, optional `after` message ID, and
`limit` of 1–100, default 100. It reads one page and records unseen messages as
`discord.MessageReceived`, oldest first. Bot messages are included. Messages already
recorded as received are skipped. Fetch workflows run one at a time, and
duplicate checks fold the log, so they survive a server restart. The workflow result
contains `received`, `fetched`, and `lastMessageId` for the next request's `after`.
Without `after`, Discord returns the latest page, not the channel's full history.

Both events contain `messageId`, `channelId`, `authorId`, `authorIsBot`, `content`,
and `timestamp`. Browser projections can import their definitions from
`stelisjs/plugins/discord/events`.

The plugin declares two trigger templates, offered under **Add trigger** → **From
templates** on the chat's Triggers page and in a bot's editor. **Discord message in a
channel** reacts to `discord.MessageReceived` where `authorIsBot` is `false` and
`channelId` is a channel the user selects, and dispatches `stelis.SendChatMessage` with
the message content and attachments to a bot the user selects. **Send bot replies to a
Discord channel** reacts to `stelis.ChatMessageSent` where `bot` is a bot the user selects
and dispatches `discord.SendMessage` with the reply as content to a channel the user
selects. Adding both with the same channel and bot lets that bot hold a conversation
there; filtering out bot authors keeps it from reacting to the reply it just posted.
Replies over 2000 characters fail the command's validation and are logged, not posted.

The channel picker lists the text and announcement channels of every server the bot
belongs to, labelled `Server / Category / #channel`, and stores the chosen channel ID.
It uses the saved bot token and does not check per-channel permissions: a channel the
bot cannot read or post to still appears, and the send or fetch fails when it runs.
Use **Refresh** at the bottom of the list after changing servers or plugin settings.

Text that matches no listed channel is kept as typed. That covers DM and thread IDs,
which the picker does not list, and command placeholders such as `{{payload.channelId}}`.
In a trigger filter it also accepts a JSON array of channel IDs, such as `["123", "456"]`,
to match any listed channel. A failed lookup shows its error in the list and does not
erase a saved ID.

Sending and receiving are separate facts. `MessageSent` is recorded after a successful
send even if `MessageReceived` already exists for that ID, and a sent event does not
prevent a receipt. Neither operation waits for the other's append.

Both receiving workflows send `discord.ImportMessage`, whose payload has the same
text fields as `MessageReceived`, plus `remoteAttachments` with Discord IDs and signed URLs.
Its handler checks received IDs before downloading and returns
`{ received: true }` after appending a new receipt, or `{ received: false }` for a
duplicate. The router runs these commands one at a time, so live delivery and history
share the same duplicate check. Import commands remain in the log even when the
handler skips a duplicate. Signed URLs appear only in import commands, never in receipts or
diagnostics. Each receipt is caused by its import command, which is
caused by the listener's startup event or the fetch command.

A message UI should key rows by `messageId` across both event types. Keep the first
message for each ID, whichever event arrives first. The event log retains both facts
while the projection displays one message.

`FetchMessages` reads history on demand; it is not needed for live delivery. The
`discord.listenForMessages` workflow uses `@discordjs/ws` for heartbeats, reconnection, and session resume.
Replayed messages and concurrent history fetches share message-ID checks against the
log. Failed incoming appends retry while the workflow is running. Shutdown closes the
connection and cancels retries before Stelis closes the log.

Connection sessions and in-flight work are not resumed after a restart. To recover messages sent
while Stelis was stopped, use `FetchMessages` with `after` set to the last recorded
message ID for that channel. The plugin handles `MESSAGE_CREATE`; it does not import
edits or deletions, expose an interactions endpoint, or automatically create Stelis chats.
Configure a handler, workflow, or trigger for `discord.MessageReceived` to react.
For bot tools, add commands to the host's `mcp.tools` and the bot's `mcpTools`.

Sending and history fetching use `@discordjs/core`'s channel helpers with a shared
`@discordjs/rest` instance. The SDK handles authentication, URLs, JSON, Discord errors,
and rate-limit queues. HTTP 429 responses wait and retry according to Discord's limits.
Other HTTP failures reject the send command or fail the fetch workflow. Network requests
receive the shutdown signal and have a 30-second timeout. Automatic retries for network
errors, timeouts, and HTTP 5xx responses are disabled. If Discord accepts a send but the
connection or local append fails, inspect the channel before retrying because a second
send can create another message.

### Received attachments

Live messages and `FetchMessages` download Discord attachments into `uploads.dir` before
recording `MessageReceived`. Its optional `attachments` array uses the portable Stelis
schema: UUIDv7 `attachmentId`, sanitized `filename`, `mediaType`, and measured byte `size`.
The schema is exported as `attachmentSchema` from `stelisjs/events`. Missing content types
become `application/octet-stream`.

The channel message template dispatches `stelis.SendChatMessage` with
`attachments: "{{payload.attachments}}"`, so valid attachments reach the bot, including
from messages containing only files. Bots receive local paths through their usual message,
history and wait APIs. Chat downloads remain available after restart. Message Content
Intent gates attachment availability as well as text, as described in the
[Discord message reference](https://docs.discord.com/developers/resources/message#attachment-object).

HTTP uploads and Discord imports share `uploads.dir`, `maxFileSize` and `maxFiles`.
Relative directories resolve against the project root. Imports download files sequentially
with a 30-second request timeout and a 120-second total budget. Only HTTPS URLs on
`cdn.discordapp.com` matching the channel and attachment IDs are accepted. Redirects are
refused and the bot token is never sent to the CDN. Expired or rejected signed URLs get
one authenticated message refresh. Transient network errors, HTTP 429 and 5xx get one
retry per file within the budget, respecting `Retry-After`.

A terminal attachment failure removes the whole batch and records
`discord.MessageImportFailed` with message and channel IDs, the attachment ID when known,
and a reason code. It returns `{ received: false, failed: true }`. The listener warns and
continues; `FetchMessages` includes `failedMessageIds` beside its counts. Fetch those IDs
again later to retry. Shutdown cancels downloads without recording a failure. A committed
receipt suppresses duplicates after restart without another download.

Back up both Postgres and the upload directory. Every imported message can store files,
including bot-authored messages and fetched history. Files that no chat message references
are reclaimed at the next startup, after chat replay succeeds. The sweep removes only
unreferenced regular files named as attachment UUIDs; other names, directories and symlinks
are left alone. Size the directory for imports that accumulate between restarts.

Sending files to Discord, importing edits or deletions, downloading links or embed previews,
and inline previews are not supported.
