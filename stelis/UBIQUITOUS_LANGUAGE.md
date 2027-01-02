# Ubiquitous language

## Log

| Term                  | Definition                                                                              | Aliases to avoid            |
| --------------------- | --------------------------------------------------------------------------------------- | --------------------------- |
| **Log**               | The single, ordered, append-only history of all Events and Commands                     | Journal, queue              |
| **Event**             | A fact that happened, with a name and a payload                                         | Message, notification       |
| **Command**           | A request for exactly one Command handler to act; the Log records how it ended          | Request, action, event      |
| **Query**             | A read answered by its Handler and never recorded in the Log                            | Read command, fetch         |
| **Envelope**          | The metadata the framework adds to every Event and Command: identity, lineage, origin   | Headers                     |
| **Stream**            | The Events of one aggregate, ordered by Version                                         | Partition                   |
| **Version**           | An Event's 1-based position in its Stream, used for optimistic concurrency              | Revision, sequence number   |
| **Schema version**    | The shape version a stored payload was written in; a row without one is at 1            | Event version               |
| **Upcaster**          | A function that moves a payload from one Schema version to the next                     | Migration, converter        |
| **Bus**               | Live, in-memory delivery of newly appended Events                                       | Broker                      |
| **Projection**        | State derived by folding Events through a pure reducer                                  | View model                  |
| **Read model**        | A database kept up to date from Events, which Query handlers read                       | Projection, view            |
| **Cached projection** | A Projection the server keeps in memory so a read folds only the newer Events           | Snapshot                    |
| **UI snapshot**       | A Projection whose state a UI's stream starts with, folded once when the server starts  | Cached projection           |
| **Kept state**        | A Projection's state at a position, which a Platform stores between sleeps              | Snapshot, cache             |
| **Live stream**       | A page's one WebSocket to the API, carrying Log entries and, when asked, live terminals | Event stream, firehose      |
| **System entry**      | An Event, Command or Query in the reserved `stelis.*` namespace, owned by the framework | Internal event, admin route |
| **Registry**          | Every Event, Command and Query that may be appended, sent or asked                      | Schema list                 |
| **Causation**         | The link from an entry to the one entry that directly caused it                         | Parent                      |
| **Correlation**       | The group of all entries descending from one initial entry                              | Trace                       |

## Reactions

| Term                | Definition                                                                                                          | Aliases to avoid                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **Command handler** | The one reaction to a Command (`defineHandler`); it may append Events and send Commands                             | Listener, action                        |
| **Handler**         | Short for Command handler; a Query's Handler only reads                                                             | Listener                                |
| **Process manager** | A reaction to Events or a cron schedule that sends Commands and never appends Events itself                         | Saga, watcher                           |
| **Trigger**         | What starts a reaction: a Command for a Command handler, Events or a cron for a Process manager                     | Subscription, rule                      |
| **getState**        | Reading a Projection's current state from inside the server                                                         |                                         |
| **Group**           | A named set of Handlers and Process managers in config; a `stelis start` process runs the Groups it is given        | Handler group, role, pool, worker group |
| **API process**     | The `stelis start` process that serves UIs and runs every Handler and Process manager outside a Group               | Web process, main process               |
| **Machine**         | A `stelis start` process without the API that runs its Groups and claims their Commands                             | Worker, agent host                      |
| **Claim**           | The `stelis.CommandClaimed` a Machine appends at version 1 of a Command's stream, so that it alone runs the Handler | Lock, lease                             |
| **Platform**        | A serverless host that runs the API, its Log and the Groups it is given, such as Cloudflare Workers                 | Provider, runtime                       |

## Access

| Term              | Definition                                                                        | Aliases to avoid      |
| ----------------- | --------------------------------------------------------------------------------- | --------------------- |
| **User role**     | A named list of the Events, Commands and Queries a request may read, send and ask | Permission set, group |
| **Machine token** | The secret that gives the processes Stelis starts full access                     | API key, admin token  |

## Runs and agents

| Term                  | Definition                                                                                                                    | Aliases to avoid          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| **Run**               | One process stelis hosts, a Step or a Bot session, which ends in success or failure                                           | Execution, task           |
| **Step**              | A Run started for a Command by `stelis.ExecuteCliCommand` or `stelis.RunAgentSession`                                         |                           |
| **Run log**           | Everything a Run wrote to its terminal, kept beside the Log for reading back                                                  | Event log, audit trail    |
| **Session**           | One Claude Code conversation, started or resumed as a Step                                                                    | Agent session             |
| **Bot**               | A chat participant made from a template, which runs an agent per batch of messages in its folder                              | Agent, assistant          |
| **Bot session**       | The Run that answers one batch of a Bot's notifications in one conversation, resuming that Bot's agent conversation there     | Session                   |
| **Profile**           | What a Bot is told at the start of each new Bot session after its template's instructions, which it writes by asking the user | Persona                   |
| **Bot trigger**       | An event of the app or a schedule that starts a Bot session, with a message that Bot wrote for itself                         | Watch, subscription       |
| **Channel**           | A conversation of users, Bots and the system, which Bots subscribe to                                                         | Chat                      |
| **Direct message**    | A Channel between the user and one Bot, opened for that Bot                                                                   | DM, private chat          |
| **Public channel**    | A Channel an app opens to every Bot: a Bot lists, reads and joins it, and the user's Mention of a Bot adds it                 | Open channel              |
| **Private channel**   | A Channel only the Bots the user chose for it are in, see and read                                                            | Closed channel            |
| **Topic**             | What a Channel is about, in plain text, which every Bot that takes a turn there is told                                       | Description, subject      |
| **Subscription**      | A Bot's place in a Channel: notified by every user message, or only when mentioned                                            | Membership                |
| **Mention**           | A Bot named in a message as `@botId`, or listed by a system message, which notifies that Bot                                  | Tag, ping                 |
| **Done message**      | A Bot's message marked `done`: it reports the work the Bot was asked for as finished                                          | Final message, completion |
| **Reply**             | A Channel message that quotes an earlier message of the same Channel                                                          | Quote                     |
| **Thread**            | A Private channel a Bot opens from a Channel for one piece of work, with a status and a summary                               | Task, sub-channel         |
| **Forwarded message** | A copy in a Thread of a message the user wrote in the Channel the Thread was opened from, with the user as its author         | Relayed, routed           |
| **Workflow**          | A set of Parts stelis runs in a Workflow run, each once the Parts it requires are done                                        |                           |
| **Workflow run**      | One pass of a Workflow through the Stages of its Parts for one key, such as one job; a key has one at a time                  |                           |
| **Workflow progress** | What the Stream of a Workflow and key holds of its latest Workflow run: its Stages and how each ended                         |                           |
| **Part**              | A named group of Stages in a Workflow, which run one after another once the Parts it requires are done                        |                           |
| **Stage**             | One unit of a Part: a Command the Workflow sends with a payload                                                               |                           |
| **Stage session**     | The Session of a Stage whose Command is `stelis.RunAgentSession`, until it finishes the Stage                                 |                           |
| **Thread stage**      | A Stage whose Command is `stelis.WorkInThread`: a Bot works on it in a Thread until it reports the work there as done         |                           |
| **Supervisor**        | The Bot a Workflow tells, in its Direct message, about a Stage that fails, stops or whose Stage session asks something        |                           |
| **Chat window**       | A Channel open in the Chat's dock, beside the page, or minimized to a bubble                                                  | Popup, panel              |
| **Comments**          | A Channel shown on a page of the app under an id the app chooses, opened as a Public channel by its first message             | Discussion                |
| **Attachment**        | A file uploaded onto a Channel message                                                                                        | Blob                      |
| **Bucket**            | Storage beside the Log's database, such as R2, for Attachments and Run logs                                                   | Blob store                |
| **Tool**              | A Command or Query an agent may call over MCP                                                                                 | Function, skill           |

## Projects

| Term                  | Definition                                                      | Aliases to avoid     |
| --------------------- | --------------------------------------------------------------- | -------------------- |
| **Stelis project**    | The directory holding a config and its events, commands and UIs | Repo (unqualified)   |
| **Target repository** | The git repository an agent works in                            | Repo (unqualified)   |
| **UI**                | A browser page that folds Projections and sends Commands        | Frontend             |
| **Template**          | A starter project `stelis create` copies                        | Example, boilerplate |
