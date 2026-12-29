/**
 * Target-level decisions. The live output controller additionally requires
 * explicit arming on the verified socket, setup and show.
 */

import { isOwnName } from './clobber.js'
import { SPEED_MASTER_LABELS } from './showPlan.js'

/**
 * The numbers the dashboard drives for a plan, with the labels Build gives them:
 * the plan's recipe slots. MAtricks
 * objects are not here: the engine never names them, the layer cues call them.
 */
export function planTargets(plan) {
  const sequences = (plan?.slots || [])
    .filter((slot) => plan?.sequences?.[slot.key] != null)
    .map((slot) => ({ no: plan.sequences[slot.key], label: slot.label }))
  const speedMasters = Object.entries(SPEED_MASTER_LABELS)
    .filter(([key]) => plan?.speedMasters?.[key] != null)
    .map(([key, label]) => plan.masterBindings?.[key]
      ? { no: plan.speedMasters[key], label: null, binding: plan.masterBindings[key] }
      : { no: plan.speedMasters[key], label })
    // Build labels a shared master DP Beat, the first entry.
    .filter(({ no }, i, all) => all.findIndex((master) => master.no === no) === i)
  return { sequences, speedMasters }
}

/**
 * A saved inventory belongs to one OSC destination. The live output controller
 * additionally binds each verification to the current connection and show.
 */
export function consoleKey(status = {}) {
  const prefix = String(status.prefix ?? '').trim().replace(/^\/+|\/+$/g, '')
  return `${status.host}:${status.port}${prefix ? '/' + prefix : ''}`
}

/** Numbers only: a check counts for exactly these sequences and speed masters. */
export function numbersKey(targets) {
  const nos = (list) => list.map((t) => t.no).sort((a, b) => a - b).join(',')
  return `seq:${nos(targets.sequences)}|speed:${nos(targets.speedMasters)}`
}

/** Does this command name one of the targets' sequences or speed masters? */
export function touchesTargets(command, targets) {
  const text = String(command)
  const seqs = new Set(targets.sequences.map((t) => t.no))
  const masters = new Set(targets.speedMasters.map((t) => t.no))
  // `Seq`/`Sequ…` and `Thru` ranges too: an operator's own command may abbreviate
  for (const m of text.matchAll(/\bSeq\w*\s+(\d+)(?:\s+Thru\s+(\d+))?/gi)) {
    const from = Number(m[1]), to = Number(m[2] ?? m[1])
    for (const no of seqs) if (no >= Math.min(from, to) && no <= Math.max(from, to)) return true
  }
  for (const m of text.matchAll(/\bMaster\s+3\.(\d+)/gi)) if (masters.has(Number(m[1]))) return true
  return false
}

/**
 * Why a fresh read does not show the app's own sequences and speed masters at
 * these numbers, or [] when it does.
 */
export function ownProblems(dump, targets) {
  if (!dump) return ['The console has not been read.']
  const problems = []
  if (dump.preview) problems.push('Leave Preview before arming output.')
  const names = new Map((dump.seq || []).map((s) => [s.no, s.name]))
  for (const { no, label } of targets.sequences) {
    if (!isOwnName(names.get(no), label)) problems.push(`Sequence ${no} is not ${label}.`)
  }
  for (const { no, label, binding } of targets.speedMasters) {
    const master = (dump.speed || []).find((m) => m.no === no)
    if (!master || (binding ? binding.no !== no || binding.name !== master.name : !isOwnName(master.name, label))) problems.push(`Speed master ${no} is not ${label}.`)
  }
  return problems
}

/**
 * May the dashboard drive these targets? `passed` and `verified` are
 * `{ host, key }` records of this session; `host` is consoleKey of the link now.
 * Returns `{ ok, via, reason }`, via 'checked' | 'verified'.
 */
export function gateStatus({ targets, host, passed = null, verified = null }) {
  const key = numbersKey(targets)
  if (passed && passed.host === host && passed.key === key) return { ok: true, via: 'checked', reason: '' }
  if (verified && verified.host === host && verified.key === key) return { ok: true, via: 'verified', reason: '' }
  const seq = targets.sequences.map((t) => t.no)
  const what = [
    seq.length ? `sequences ${Math.min(...seq)}–${Math.max(...seq)}` : '',
    targets.speedMasters.length ? `speed masters ${targets.speedMasters.map((t) => t.no).join(' and ')}` : '',
  ].filter(Boolean).join(' or ')
  return {
    ok: false,
    via: null,
    reason: `Not sending to ${what}: not checked on this console yet. `
      + 'Verify Console before arming. Recipe playback requires a complete read.',
  }
}

/**
 * The dashboard header's console line, one source for its dot and words: "Sending to" with a green dot
 * only when the link is up, the console answers and the send gate is open.
 * Diagnostic reads are still possible while disarmed. The count includes
 * every locally accepted command and cannot establish receipt.
 */
export function consoleHeader({ ready, reachable, lastError, gateOk, host, port, sentCount = 0, desk, preview }) {
  if (!ready) return { dot: 'error', text: 'Console not connected' }
  const at = `${host}:${port}`
  const sent = `${sentCount} sent`
  if (reachable === false || lastError) return { dot: 'ready', text: `Console ${at}: ${lastError || 'no answer'} · ${sent}` }
  if (!gateOk) return { dot: 'ready', text: `Holding the show's commands · ${at} · ${sent}` }
  if (reachable !== true) return { dot: 'ready', text: `Sending to ${at}, no answer yet · ${sent}` }
  if (preview) return { dot: 'ready', text: `Blocked by Preview on the desk · ${at}` }
  if (desk && !desk.ok) return { dot: 'ready', text: `Desk not confirming · ${desk.missed} missed · ${at}` }
  if (desk?.ms != null) return { dot: 'connected', text: [`Desk confirmed ${desk.cue || 'the link'}`, `${desk.ms} ms`, desk.missed && `${desk.missed} missed`, at].filter(Boolean).join(' · ') }
  return { dot: 'connected', text: `Sending to ${at} · ${sent}` }
}

/** What a run of `Lua "…"` lines did, as one short line. */
function luaLine(lines) {
  if (lines.some((e) => /^Lua "local (t|r)=DP.* f\('/.test(e.command))) return 'Lua: read show'
  if (lines.some((e) => /DP_SRC/.test(e.command))) return 'Lua: plugin upload'
  return 'Lua: console check'
}

/** The log's last `count` lines, newest first, each run of Lua lines shown as one line. */
export function recentLines(log, count = 7) {
  const rows = []
  for (const entry of log) {
    const prev = rows.at(-1)
    if (/^Lua "/.test(entry.command)) {
      if (prev?.lua) prev.lua.push(entry)
      else rows.push({ ...entry, lua: [entry] })
    } else rows.push(entry)
  }
  return rows.slice(-count).reverse().map(({ lua, ...row }) => (lua
    ? { ...row, command: lua.length > 1 ? `${luaLine(lua)} (${lua.length} lines)` : luaLine(lua), ok: lua.every((e) => e.ok), error: lua.find((e) => !e.ok)?.error }
    : row))
}

/** Should this one command go out? `{ send, via }`; commands that name none of the targets always go. */
export function dashboardDecision(command, gate) {
  if (!touchesTargets(command, gate.targets)) return { send: true, via: 'free' }
  const status = gateStatus(gate)
  return { send: status.ok, via: status.via }
}

/**
 * The engine's sender checks the current connection for each dispatch.
 */
export function createGatedSend({ send, getGate }) {
  let blocked = 0
  const gatedSend = (command, action) => {
    const decision = dashboardDecision(command, getGate())
    if (!decision.send) { blocked += 1; return false }
    send(command, action)
    return true
  }
  gatedSend.blockedCount = () => blocked
  return gatedSend
}

// ── This session's record (memory only, never saved) ─────────────────────────

const trust = { passed: null, verified: null }
const listeners = new Set()
const changed = () => { for (const listener of listeners) listener() }

export function getTrust() {
  return { ...trust }
}

export function recordPassed(host, targets) {
  trust.passed = { host, key: numbersKey(targets) }
  changed()
}

export function recordVerified(host, targets) {
  trust.verified = { host, key: numbersKey(targets) }
  changed()
}

/** Build or removal sent: what was checked or verified may have changed, so the dashboard reads again. */
export function forgetChecks() {
  trust.passed = null
  trust.verified = null
  changed()
}

export function onTrustChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
