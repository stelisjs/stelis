// Scripted bots can collect their tool's outcome through the HTTP API.
const workflowId = process.argv[2];
const url = `${process.env.STELIS_URL}/api/workflows/${encodeURIComponent(workflowId)}/wait`;
for (;;) {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`Workflow wait failed: ${response.status} ${await response.text()}`);
  const outcome = await response.json();
  if (outcome.pending) continue;
  if (outcome.status !== "succeeded") throw new Error(JSON.stringify(outcome));
  console.log(JSON.stringify(outcome, null, 2));
  break;
}
