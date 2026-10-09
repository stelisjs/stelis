#!/usr/bin/env bash
# The packed package on a machine that has nothing: a stock node image, no repo,
# no package manager store, no global installs, no dev dependencies. The smoke
# test proves the tarball is complete; this proves it is complete somewhere a
# developer's own environment cannot quietly help.
#
# Minutes and a Docker daemon, so it is not part of `pnpm test:integration`:
#   ./stelis/scripts/fresh-machine.sh
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
network="stelis-fresh-$$"
postgres="stelis-fresh-pg-$$"

cleanup() {
  docker rm -f "$postgres" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

echo "==> packing"
(cd "$repo" && pnpm pack --pack-destination "$work" >/dev/null)
tarball="$(ls "$work"/*.tgz | head -1)"
echo "    $(basename "$tarball")"

echo "==> postgres"
docker network create "$network" >/dev/null
docker run -d --name "$postgres" --network "$network" \
  -e POSTGRES_USER=stelis -e POSTGRES_PASSWORD=stelis -e POSTGRES_DB=stelis \
  postgres:18.4 >/dev/null
until docker exec "$postgres" pg_isready -U stelis -d stelis >/dev/null 2>&1; do sleep 1; done

echo "==> installing and scaffolding in node:24"
docker run --rm --network "$network" \
  -v "$tarball:/tmp/stelis.tgz:ro" \
  -e "DATABASE_URL=postgres://stelis:stelis@$postgres:5432/stelis" \
  -w /work node:24 bash -euo pipefail -c '
    npm init -y >/dev/null
    npm install --no-fund --no-audit /tmp/stelis.tgz >/dev/null

    ./node_modules/.bin/stelis create demo
    cd demo
    # The template pins the version that scaffolded it, which is on no registry.
    node -e "
      const fs = require(\"node:fs\");
      const pkg = JSON.parse(fs.readFileSync(\"package.json\", \"utf8\"));
      pkg.dependencies[\"stelis\"] = \"file:/tmp/stelis.tgz\";
      fs.writeFileSync(\"package.json\", JSON.stringify(pkg, null, 2));
    "
    npm install --no-fund --no-audit >/dev/null

    ./node_modules/.bin/stelis start > /tmp/start.log 2>&1 &
    for _ in $(seq 1 60); do
      grep -q "stelis server" /tmp/start.log && break
      sleep 1
    done
    cat /tmp/start.log
    grep -q "stelis server" /tmp/start.log || { echo "the server never came up"; exit 1; }

    # A `Tick` starts the loop, as the notes UI button does: `noteOnTick` runs a
    # workflow step.
    node --input-type=module -e "
      const res = await fetch(\"http://localhost:1234/api/events\", {
        method: \"POST\",
        headers: { \"content-type\": \"application/json\" },
        body: JSON.stringify({ type: \"Tick\", payload: { n: 1 }, origin: \"ui:notes\" }),
      });
      if (!res.ok) throw new Error(\"emit failed: \" + res.status + \" \" + (await res.text()));
    "

    for _ in $(seq 1 30); do
      ./node_modules/.bin/stelis runs --type stelis.workflow.step | grep -q noteOnTick && exit 0
      sleep 1
    done
    echo "no noteOnTick step ever started"
    exit 1
  '

echo "==> fresh machine ok"
