# Cron triggers start workflows

A workflow declares a schedule with `trigger: cron(expression)`. Stelis validates the
expression and owns its timer. Each matching minute appends `stelis.CronTriggered` with
the workflow name, expression, and scheduled timestamp. The router starts only the
named workflow, even when several workflows share one schedule.

Scheduled handlers use the usual workflow context. They may call functions directly,
fold the log, emit events, send commands, dispatch tasks, and execute process steps.
The tick is their causation and correlation root. Process steps own their terminals,
logs, and task outcomes.

The workflow's concurrency limit applies to scheduled instances. Ticks queue while
the limit is reached. Timers start after historical replay and stop during shutdown.
Historical ticks and minutes missed during downtime never start instances. Active
instances and queued ticks follow the workflow restart policy.

`GET /api/workflows` exposes definitions, triggers, next scheduled times, and instance
history. The dashboard presents these together in its workflows tab.
