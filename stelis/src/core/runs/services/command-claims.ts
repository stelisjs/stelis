import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import { ConcurrencyError } from "../../eventsourcing/errors/event-errors.js";
import { CommandClaimed } from "../../system/events/stelis-events.js";

export const commandStream = (commandId: string): string =>
  `stelis.command-${commandId}`;

export interface MachineIdentity {
  machineId: string;
  machine: string;
}

export interface CommandClaims {
  readonly owner: MachineIdentity;
  claim(command: Envelope): Promise<boolean>;
}

export function logClaims(
  log: EventLog,
  owner: MachineIdentity,
): CommandClaims {
  return {
    owner,
    async claim(command) {
      try {
        await log.append(
          CommandClaimed.create({
            commandId: command.id,
            command: command.type,
            ...owner,
          }),
          {
            origin: "stelis",
            causationId: command.id,
            correlationId: command.correlationId,
            streamId: commandStream(command.id),
            expectedVersion: 0,
          },
        );
        return true;
      } catch (err) {
        if (err instanceof ConcurrencyError) {
          return false;
        }
        throw err;
      }
    },
  };
}
