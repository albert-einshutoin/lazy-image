#!/bin/sh
set -eu
export UV_THREADPOOL_SIZE=4
for version in 2.0.0 2.0.1; do
  dir=".tmp/npm-$version"
  mkdir -p .tmp
  mkdir "$dir"
  echo '{"private":true}' > "$dir/package.json"
  npm install --prefix "$dir" --registry=https://registry.npmjs.org/ --ignore-scripts --no-audit --no-fund \
    --save-exact --include=optional "@alberteinshutoin/lazy-image@$version"
done
node scripts/bench/published.cjs "$@"
