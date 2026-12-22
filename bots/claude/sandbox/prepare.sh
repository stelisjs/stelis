#!/bin/sh
# prepare.sh, in the sandbox as root, before a folder's first session after stelis starts
# - curl <nodejs.org> | tar -xz -C /usr/local installs Node when the sandbox has none.
# - corepack enable puts pnpm on the PATH when it is missing.
# - printf … > /usr/local/bin/stelis puts the app's stelis on the PATH, which the hooks of a bot's session call.
set -e
stelis=$1
node_major=$2

if ! node --version >/dev/null 2>&1; then
  arch=$(uname -m | sed -e s/aarch64/arm64/ -e s/x86_64/x64/)
  version=$(curl -fsSL https://nodejs.org/dist/index.json | grep -o '"version":"v'"$node_major"'[^"]*"' | head -1 | cut -d'"' -f4)
  curl -fsSL "https://nodejs.org/dist/$version/node-$version-linux-$arch.tar.gz" | tar -xz -C /usr/local --strip-components=1
fi
if ! command -v pnpm >/dev/null; then
  command -v corepack >/dev/null || npm install --global corepack >/dev/null
  corepack enable
fi
printf '#!/bin/sh\nexec "%s" "$@"\n' "$stelis" > /usr/local/bin/stelis
chmod +x /usr/local/bin/stelis
