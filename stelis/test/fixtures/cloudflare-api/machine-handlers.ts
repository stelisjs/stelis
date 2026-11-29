import { channelHandlers } from "../../../src/core/bots/handlers/chat-handlers.ts";
import { executeCliCommandHandler } from "../../../src/core/runs/handlers/execute-cli-command.ts";
import { reopenRunHandler } from "../../../src/core/runs/handlers/reopen-run.ts";
import {
  readSessionTitleHandler,
  runAgentSessionHandler,
} from "../../../src/core/sessions/handlers/session-handlers.ts";

export const machineHandlers = [
  ...channelHandlers,
  executeCliCommandHandler,
  runAgentSessionHandler,
  reopenRunHandler,
  readSessionTitleHandler,
];
