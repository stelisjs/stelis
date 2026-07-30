// The two panels that are not a fold: pipeline instances and feeder health, both
// read from the running process rather than from the log.

import type { FeederHealth, PipelineInstance, Snapshot } from "./api.ts";

export interface PipelinesProps {
  snapshot: Snapshot<{ pipelines: PipelineInstance[] }>;
  // Sends the event log to the events this instance produced.
  onShowEvents(query: string): void;
}

export function Pipelines({ snapshot, onShowEvents }: PipelinesProps) {
  const { pipelines } = snapshot.value;
  return (
    <section data-testid="pipelines">
      <Stale error={snapshot.error} />
      {pipelines.length === 0 && <p>No pipeline instance has started.</p>}
      <table>
        <tbody>
          {pipelines.map((instance) => (
            <tr key={instance.pipelineId} data-testid={`pipeline-${instance.pipelineId}`}>
              <td>{instance.name}</td>
              <td>
                <span className={`flag ${instance.status}`} data-testid="pipeline-status">
                  {instance.status}
                </span>
              </td>
              <td>{stateLabel(instance.stateValue)}</td>
              <td>
                {instance.orphanedOutcomes.length > 0 && (
                  <span className="flag orphaned" data-testid="pipeline-orphaned">
                    {instance.orphanedOutcomes.length} orphaned — re-trigger needed
                  </span>
                )}
              </td>
              <td>
                <button onClick={() => onShowEvents(instance.pipelineId)}>events</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function Feeders({ snapshot }: { snapshot: Snapshot<{ feeders: FeederHealth[] }> }) {
  const { feeders } = snapshot.value;
  return (
    <section data-testid="feeders">
      <Stale error={snapshot.error} />
      {feeders.length === 0 && <p>This project declares no feeders.</p>}
      <table>
        <tbody>
          {feeders.map((feeder) => (
            <tr key={feeder.name} data-testid={`feeder-${feeder.name}`}>
              <td>{feeder.name}</td>
              <td>
                <span className={`flag ${feeder.status}`}>{feeder.status}</span>
              </td>
              <td>{feeder.crashes} crashes</td>
              <td>{feeder.lastError}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Stale({ error }: { error?: string }) {
  if (error === undefined) return null;
  return <p className="flag orphaned">Showing the last good read — refresh failed: {error}</p>;
}

// A machine in a nested state reports an object rather than a string.
function stateLabel(stateValue: unknown): string {
  if (stateValue === undefined) return "";
  return typeof stateValue === "string" ? stateValue : JSON.stringify(stateValue);
}
