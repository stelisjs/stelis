import type { ServerResponse } from "node:http";

const CLIENT_SHUTDOWN_GRACE_MS = 250;

export function afterResponse(
  response: ServerResponse,
  action: () => void,
): void {
  const schedule = () => setTimeout(action, CLIENT_SHUTDOWN_GRACE_MS).unref();
  if (response.writableFinished) {
    schedule();
    return;
  }
  if (response.destroyed) {
    return;
  }
  const cleanup = () => {
    response.off("finish", finish);
    response.off("close", cleanup);
  };
  const finish = () => {
    cleanup();
    schedule();
  };
  response.once("finish", finish);
  response.once("close", cleanup);
}
