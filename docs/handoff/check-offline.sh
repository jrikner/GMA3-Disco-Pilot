#!/bin/bash
# Keep the same Node network double as the 18 December verification run.
# This is for the audited Node tests only. It is not a general OS sandbox.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-quick}" in
  quick) suites=(tests/{individualPools,individualSequences,buildDestinations,allocateBuild,fixtureMap,wada}.test.mjs) ;;
  full) suites=(tests/*.test.mjs) ;;
  *) echo 'Usage: bash docs/handoff/check-offline.sh [quick|full]' >&2; exit 64 ;;
esac
test -f package.json && test -f docs/handoff/offline.cjs && test -d node_modules || {
  echo 'Missing local dependencies or handoff files. Check the original workspace.' >&2
  exit 1
}
umask 077
out="$(mktemp -d "${TMPDIR:-/tmp}/disco-handoff.XXXXXXXX")"
export TMPDIR="$out" PROOF_LOG="$out/network.log" DISCO_ISOLATED=1
unset MONITOR_OUTPUT
echo "Evidence in $out"
run_node() {
  node --require "$PWD/docs/handoff/offline.cjs" "$@"
}
run_node --test --test-concurrency=2 "${suites[@]}" >"$out/tests.log" 2>&1 || {
  tail -n 60 "$out/tests.log"
  exit 1
}
tail -n 8 "$out/tests.log"
if [ "${1:-quick}" = full ]; then
  for probe in live-bpm bpm-detection drop-detection playback-drops; do
    run_node "scripts/test-$probe.mjs" > "$out/$probe.log" 2>&1 || {
      tail -n 10 "$out/$probe.log" | cut -c1-300
      exit 1
    }
  done
  node - "$out/playback-drops.log" <<'JS'
const lines = require('node:fs').readFileSync(process.argv[2],'utf8').trim().split('\n')
const result = JSON.parse(lines.find(line=>line.startsWith('{"detector"')))
console.log('Playback benchmark', JSON.stringify({
  frames:result.frames, hits:result.hits, missed:result.missed, matches:result.matches,
  falseTriggers:result.falseTriggers, manual:result.manual
}))
if (result.missed) console.warn('OPEN: playback missed labelled drops. Test exit status alone is insufficient.')
JS
fi
test -s "$PROOF_LOG"
if grep -q FORBIDDEN "$PROOF_LOG"; then
  echo 'An unexpected network call was blocked. Inspect network.log.' >&2
  exit 1
fi
echo 'Finished offline tests. Hardware remains unqualified.'
