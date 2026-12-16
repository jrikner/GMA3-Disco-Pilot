// Offline assertions for the recording linked in README.md.
const assert = require("node:assert/strict")
const [track, unloaded] = require("node:fs").readFileSync(0, "utf8").trim().split("\n").map(JSON.parse)
assert.equal(track.grid.length, 1024)
assert.equal(track.phrases.length, 20)
assert.equal(track.endBeat, 1008)
const changes = track.phrases.filter((entry, index) =>
  entry.kind === "chorus" && track.phrases[index - 1]?.kind === "up"
)
assert.deepEqual(changes.map(entry => entry.beat), [227, 627])
assert.equal(unloaded.trackId, null)
console.log("Recorded XDJ-AZ phrase checks passed.")
