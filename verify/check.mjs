// Must not break: Build never overwrites or clears anything on the operator's console that the clobber
// check did not prove free. A small model of one session (Build step, a console, the dashboard), whose
// steps call the app's own pure functions: buildShowPlan, buildGate, checkTargets, freshProblems,
// inventoryRemoval (buildInventory.js) and gateStatus / dashboardDecision (sendGate.js).
//
//   node verify/check.mjs [--json]
//
// The checker below the ENGINE line is the 100x property checker, unchanged.
const num = (value, fallback) => (value === undefined ? fallback : Number(value));
const MAX_STATES = num(process.env.MAX_STATES, 200000);
const MAX_DEPTH = num(process.env.MAX_DEPTH, Infinity);

// ---- The implementation under test: the app's own functions. ----
import {
  LAYER_SLOTS, PRESET_POOLS, SPEED_MASTER_LABELS, buildShowPlan, matricksLabel, parseScriptText, scriptToText,
} from '../src/ma3/showPlan.js';
import { buildGate, checkTargets, connectionKey, freshProblems, keepCheck, scriptTargets, targetsKey } from '../src/ma3/clobber.js';
import { consoleKey, dashboardDecision, numbersKey, ownProblems, planTargets } from '../src/ma3/sendGate.js';
import {
  captureInventory, inventoryRange, inventoryRemoval, locallyOwned, removalComplete, reserveSlots, retainedSlots, targetSnapshot,
} from '../src/ma3/buildInventory.js';
import { MATRICKS_POOL } from '../src/engine/looks.js';

const HOST = '10.0.0.5';
const PORT = 8000;
const MOVE = 2; // the movement speed master, left at its default
const OPERATOR_SEQ = 905; // a number inside the app's block that the operator may store into
const OPERATOR_PRESET = '1.905'; // a dimmer preset slot inside the app's block that the operator may store into
// ponytail: one dimmer-only group keeps the script at ~1600 lines (sequences, dimmer phasers and all 9 MAtricks) so
// the search stays under a minute; colour, position and beam pools add Store lines of the same shapes.
const GROUPS = [{ maGroupName: 'Pars', attributes: { dim: true } }];

const plans = new Map();
/** The plan and the command list the Build step would send for this session (memoised, pure). */
function planOf(s) {
  const key = `${s.start}|${s.beat}|${s.edit}`;
  if (!plans.has(key)) {
    const plan = buildShowPlan({ fixtureGroups: GROUPS, show: { seqStart: s.start, beatSpeedMaster: s.beat, moveSpeedMaster: MOVE } });
    const commands = parseScriptText(scriptToText(plan.script));
    // The operator may edit the script text before sending: claim an object by giving it the operator's own name,
    // add a ClearAll, add a line Build never writes, or take away the Preview On that opens the block.
    if (s.edit === 'claim') commands.splice(-1, 0, `Label Sequence ${OPERATOR_SEQ} "Operator ${OPERATOR_SEQ}"`);
    if (s.edit === 'clearall') commands.splice(-1, 0, 'ClearAll');
    if (s.edit === 'delete') commands.splice(-1, 0, `Delete Sequence ${OPERATOR_SEQ} /NoConfirmation`);
    if (s.edit === 'unframed') commands.shift();
    plans.set(key, { plan, commands });
  }
  return plans.get(key);
}
// ponytail: the app's functions are pure, so each result is cached by its inputs (the first call of every input runs
// the real code). Without it one state costs ~18 ms, as every check re-reads the ~1600-line script.
const cache = new Map();
const once = (key, run) => { if (!cache.has(key)) cache.set(key, run()); return cache.get(key); };
const pk = (s) => `${s.start}|${s.beat}|${s.edit}`;
const targetsOf = (s) => once(`targets|${pk(s)}`, () => scriptTargets(planOf(s).commands));
const gateOf = (s) => once(`gate|${pk(s)}|${JSON.stringify(realCheck(s))}|${link(s)}`, () => buildGate({ commands: planOf(s).commands, check: realCheck(s), host: link(s) }));
const link = (s) => connectionKey({ host: HOST, port: PORT, connectionId: s.conn });
const dashHost = () => consoleKey({ host: HOST, port: PORT });

/** BuildShow's readFor: the reader looks at 901–1200 and at the block the commands name (reader.js). */
function readRange({ sequences, matricks, presets }) {
  const numbers = [...sequences, ...matricks].map((t) => t.no).concat(presets.map((p) => Number(p.no.split('.')[1])));
  return numbers.length ? [Math.min(901, ...numbers), Math.max(1200, ...numbers)] : [901, 1200];
}

/** What the show reader reports for this console (reader.js dump shape). Assumed truthful. */
function dumpOf(c, [lo, hi]) {
  const inBlock = (pool) => Object.keys(pool).map(Number).filter((no) => no >= lo && no <= hi).sort((a, b) => a - b);
  return {
    v: 1, show: 'rehearsal', preview: c.preview, seqRange: [lo, hi],
    seqUsed: inBlock(c.seq), seq: inBlock(c.seq).map((no) => ({ no, name: c.seq[no], cues: 1, lines: 1, mats: 0 })),
    mat: inBlock(c.mat).map((no) => ({ no, name: c.mat[no] })), matSize: 1000,
    // the preset pools Build stores in, each read over the same block; the group the recipes select
    presets: Object.entries(c.pre).map(([ref, name]) => ({ pool: Number(ref.split('.')[0]), no: Number(ref.split('.')[1]), name, d: 1, users: [] }))
      .filter((p) => p.no >= lo && p.no <= hi), presetPools: Object.values(PRESET_POOLS),
    groups: GROUPS.map((g, i) => ({ no: i + 1, name: g.maGroupName })),
    speed: Array.from({ length: 16 }, (_, i) => {
      const name = c.speed[i + 1];
      return { no: i + 1, name: name ?? `Speed${i + 1}`, refs: name && !name.startsWith('DP ') ? 2 : 0, fader: c.moved.includes(i + 1) ? 13 : 50 };
    }),
  };
}

/** The console carrying out a command list (stand-in for grandMA3; the names Build and removal leave). */
function execute(c, commands) {
  const next = { ...c, seq: { ...c.seq }, mat: { ...c.mat }, speed: { ...c.speed }, pre: { ...c.pre } };
  for (const line of commands) {
    let m;
    if ((m = line.match(/^Store Sequence (\d+) /))) next.seq[m[1]] ??= `Sequence ${m[1]}`;
    if ((m = line.match(/^Label Sequence (\d+) "([^"]*)"$/))) next.seq[m[1]] = m[2];
    if ((m = line.match(/^Store MAtricks (\d+) /))) next.mat[m[1]] ??= `MAtricks ${m[1]}`;
    if ((m = line.match(/^Label MAtricks (\d+) "([^"]*)"$/))) next.mat[m[1]] = m[2];
    // a master given back its default name is a default master again (removal also sets it back to 60 BPM)
    if ((m = line.match(/^Label Master 3\.(\d+) "([^"]*)"$/))) { if (m[2] === `Speed${m[1]}`) delete next.speed[m[1]]; else next.speed[m[1]] = m[2]; }
    if ((m = line.match(/^Store Preset (\d+\.\d+) /))) next.pre[m[1]] ??= `Preset ${m[1]}`;
    if ((m = line.match(/^Label Preset (\d+\.\d+) "([^"]*)"$/))) next.pre[m[1]] = m[2];
    if ((m = line.match(/^Delete Preset (\d+\.\d+) /))) delete next.pre[m[1]];
    if ((m = line.match(/^Delete Sequence (\d+) /))) delete next.seq[m[1]];
    if ((m = line.match(/^Delete MAtricks (\d+) /))) delete next.mat[m[1]];
  }
  return next;
}

/** The check as BuildShow keeps it ({ host, key, result }), from the model's record. */
const realCheck = (s) => (s.check ? { host: connectionKey({ host: HOST, port: PORT, connectionId: s.check.conn }), key: s.check.key, result: { status: s.check.status } } : null);

function checkConsole(s) {
  const { commands } = planOf(s);
  const targets = targetsOf(s);
  const result = once(`check|${pk(s)}|${JSON.stringify(s.console)}`, () => checkTargets(dumpOf(s.console, readRange(targets)), targets));
  const check = { conn: s.conn, targets: specTargets(s), key: targetsKey(targets), status: result.status, at: s.console };
  // BuildShow records a passed check for the dashboard (recordPassed in sendGate.js).
  const passed = result.status === 'passed' ? { host: dashHost(), key: numbersKey(targets), nums: specNumbers(check.targets) } : s.passed;
  return { ...s, check, passed };
}

function build(s) {
  const { commands } = planOf(s);
  const gate = gateOf(s);
  if (!gate.ok) throw new Error(gate.reason);
  // sendChecked: the console is read again right before sending.
  const problems = once(`fresh|${pk(s)}|${JSON.stringify(s.console)}`, () => freshProblems(commands, dumpOf(s.console, readRange(targetsOf(s)))));
  if (problems.length) throw new Error(problems.join(' '));
  const targets = targetsOf(s);
  const before = dumpOf(s.console, readRange(targets));
  if (targetSnapshot(before, targets) !== targetSnapshot(dumpOf(s.check.at, readRange(targets)), targets)) {
    throw new Error('an affected object changed');
  }
  const console = execute(s.console, commands);
  const after = dumpOf(console, readRange(targets));
  const retained = retainedSlots(saved(s), dashHost(), before, targets).sort();
  const id = JSON.stringify([s.start, s.beat, retained]);
  const record = captureInventory(id, dashHost(), after, targets);
  record.retained = retained;
  const inventory = { start: s.start, beat: s.beat, retained };
  records.set(id, record);
  return { ...s, console, inventory, check: null, passed: null, verified: null };
}

// Intern identical read-backs so the checker does not clone the full labelled
// target list on every edge. The key captures every varying field of a build.
const records = new Map();
const saved = ({ inventory: r }) => r ? records.get(JSON.stringify([r.start, r.beat, r.retained])) : null;
function owned(record, takeover = false) {
  if (!record) return false;
  return once('owned|' + record.id + '|' + takeover, () => {
    const values = new Map();
    const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
    reserveSlots(storage, record.id, dashHost(), record.show, record.targets);
    if (takeover) reserveSlots(storage, 'other setup', dashHost(), record.show, { presets: record.targets.presets.slice(0, 1) });
    return locallyOwned(storage, record);
  });
}

function removalOf(s) {
  if (!s.check || realCheck(s).host !== link(s)) return [];
  const record = saved(s);
  if (!owned(record)) return [];
  return once('removal|' + record.id + '|' + JSON.stringify(s.check.at), () =>
    inventoryRemoval(record, dashHost(), dumpOf(s.check.at, readRange(inventoryRange(targetsOf(s), record)))));
}

function remove(s, takeover) {
  const removal = removalOf(s);
  if (!removal.length) throw new Error('nothing of Disco Pilot to remove');
  const record = saved(s);
  const range = readRange(inventoryRange(targetsOf(s), record));
  const problems = freshProblems(removal, dumpOf(s.console, range), dump => inventoryRemoval(record, dashHost(), dump));
  if (problems.length) throw new Error(problems.join(' '));
  if (!owned(record, takeover)) throw new Error('ownership changed after check');
  const console = execute(s.console, removal);
  if (!removalComplete(record, dashHost(), dumpOf(console, range))) throw new Error('removal incomplete');
  return { ...s, console, inventory: null, check: null, passed: null, verified: null };
}

function verifyConsole(s) {
  const targets = planTargets(planOf(s).plan);
  const problems = ownProblems(dumpOf(s.console, [901, 1200]), targets);
  if (problems.length) throw new Error(problems.join(' '));
  return { ...s, verified: { host: dashHost(), key: numbersKey(targets), nums: specNumbers(specTargets({ ...s, edit: null })) } };
}

/** The engine sends to the app's base sequence; the dashboard gate decides (show.js createGatedSend). */
function dashSend(s, what) {
  const { plan } = planOf(s);
  const gate = { targets: planTargets(plan), host: dashHost(), passed: s.passed, verified: s.verified };
  // 'app': the engine's base sequence; 'free': an operator's own command that names none of the app's numbers.
  const decision = dashboardDecision(what === 'app' ? `On Sequence ${plan.sequences.base}` : 'Go+ Sequence 12', gate);
  if (!decision.send) throw new Error('the dashboard gate is shut');
  return s; // sent: the step is a self-loop, a shut gate throws
}

// ---- The spec, written from the plan's numbers and labels, not from the command parser. ----
const DP = /^DP /;
/** Every number the Build step writes, with the label it gives: [kind, no, label]. */
function specTargets(s) {
  const { plan } = planOf(s);
  const seqLabel = Object.fromEntries(LAYER_SLOTS.map((slot) => [slot.key, slot.label]));
  const list = Object.entries(plan.sequences).filter(([, no]) => no != null).map(([key, no]) => ['seq', no, seqLabel[key]]);
  if (s.edit === 'claim') {
    const at = list.findIndex(([, no]) => no === OPERATOR_SEQ);
    if (at >= 0) list[at] = ['seq', OPERATOR_SEQ, `Operator ${OPERATOR_SEQ}`];
    else list.push(['seq', OPERATOR_SEQ, `Operator ${OPERATOR_SEQ}`]);
  }
  if (s.edit === 'delete' && !list.some(([, no]) => no === OPERATOR_SEQ)) list.push(['seq', OPERATOR_SEQ, null]);
  MATRICKS_POOL.forEach((variant) => { if (plan.matricks[variant.id] != null) list.push(['mat', plan.matricks[variant.id], matricksLabel(variant)]) });
  list.push(['speed', s.beat, SPEED_MASTER_LABELS.beat], ['speed', MOVE, SPEED_MASTER_LABELS.move]);
  for (const { ref, label } of plan.presets || []) list.push(['pre', ref, label]);
  return list.sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));
}
const specNumbers = (targets) => targets.filter(([kind]) => kind !== 'mat' && kind !== 'pre').map(([kind, no]) => `${kind}${no}`).sort().join(',');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Every label the layered build gives a preset (the plan's presets): a rebuild may store over any of them. */
const PRESET_LABELS = new Set([901, 905].flatMap((start) => (buildShowPlan({ fixtureGroups: GROUPS, show: { seqStart: start } }).presets || []).map((p) => p.label)));
const ownPreset = (name) => PRESET_LABELS.has(name);
/** Free on this console: nothing there, or the app's own object under the DP label this target gives. */
function freeOn(c, [kind, no, label]) {
  const own = (name) => DP.test(label ?? '') && name === label;
  if (kind === 'pre') return c.pre[no] === undefined || own(c.pre[no]) || (DP.test(label ?? '') && ownPreset(label) && ownPreset(c.pre[no]));
  if (kind === 'seq') return c.seq[no] === undefined || own(c.seq[no]);
  if (kind === 'mat') return no <= 1000 && (c.mat[no] === undefined || own(c.mat[no]));
  return (c.speed[no] === undefined && !c.moved.includes(no)) || own(c.speed[no]);
}
const provedFree = (c, targets) => !c.preview && targets.every((t) => freeOn(c, t));
// Independent ownership spec, based on the saved plan's objects, never the
// current wizard numbers or an open-ended search for DP-prefixed names.
const keyFor = (kind, no) => ({ seq: 'sequences', mat: 'matricks', pre: 'presets', speed: 'speedMasters' })[kind] + ':' + no;
const recorded = r => r ? once('recorded|' + r.start + '|' + r.beat, () => specTargets({ start: r.start, beat: r.beat, edit: null })) : [];
function expectedInventory(b) {
  const prior = recorded(b.inventory);
  const targets = specTargets(b);
  const retained = new Set();
  for (const [kind, no] of targets) {
    const name = b.console[kind][no];
    if (name === undefined) continue;
    const slot = keyFor(kind, no);
    if (!prior.some(([k, n, label]) => kind === k && no === n && name === label) || b.inventory.retained.includes(slot)) retained.add(slot);
  }
  if ([...retained].some(key => key.startsWith('sequences:'))) {
    for (const [kind, no] of targets) if (kind !== 'seq') retained.add(keyFor(kind, no));
  }
  return { start: b.start, beat: b.beat, retained: [...retained].sort() };
}
function ownObjects(c, inventory) {
  if (!inventory || c.preview) return [];
  const disposable = [];
  for (const [kind, no, label] of recorded(inventory)) {
    const name = c[kind][no];
    if (name === undefined) continue;
    if (name !== label) return []; // changed objects block the whole removal
    if (!inventory.retained.includes(keyFor(kind, no))) disposable.push(kind + no);
  }
  return disposable;
}
/** Write targets of a command list: [kind, no] for every Store, Label, Set, Assign or Delete (a preset by its ref). */
function writes(commands) {
  const out = [];
  for (const line of commands) {
    const m = line.match(/^(?:Store|Label|Set|Assign|Delete) (?:(Sequence|MAtricks|Master 3\.)\s?(\d+)|Preset (\d+\.\d+))/);
    if (m?.[3]) out.push(['pre', m[3]]);
    else if (m) out.push([m[1] === 'Sequence' ? 'seq' : m[1] === 'MAtricks' ? 'mat' : 'speed', Number(m[2])]);
  }
  return out;
}
const noClearAll = (commands) => !commands.some((c) => /\bClearAll\b/i.test(c)) || 'a command list contains ClearAll';
/** BuildShow after an edit of the numbers or the script: keepCheck decides whether the check still counts. */
const change = (s, field, value) => { const next = { ...s, [field]: value }; return { ...next, check: keepCheck(s.check, planOf(next).commands) }; };
const checkFollows = (b, a) => same(a.check, b.check && same(b.check.targets, specTargets(a)) ? b.check : null) || 'a check survives a change of the targets it was made for, or is lost without one';
const gateShut = (s) => !gateOf(s).ok || 'Build is still allowed';

const model = {
  name: 'Build and dashboard against one operator console',
  assumptions: [
    'one dimmer-only fixture group (layered: its 12 dimmer presets in pool 1 from the start); the sequences start at 901 or 905, the beat speed master is 1 or 3, movement on 2',
    'presets only in pool 1, as the dimmer-only rig stores; the operator stores at most one preset (1.905); the reader returns d 1 for every preset',
    'the operator owns speed master 1 from the start and may store into sequence 905; Preview and moved speed masters are checked by tests/clobber.test.mjs, not here',
    'one endpoint and show, constant sequence counts and preset data counts, every replacement conflict confirmed; the local slot ledger may be superseded immediately before removal',
    'the show reader reports the console truthfully (dumpOf); the console carries out commands as execute() says',
    'runBuild\'s Preview handshake and the OSC queue are async and are tested in tests/clobber.test.mjs, not here',
    'two connections at most: the connection id only grows, as in the OSC client',
    'the dashboard sends one command to the app\'s base sequence; the engine\'s other commands pass the same gate',
  ],
  refuses: 'throw',
  init: () => ({
    start: 901, beat: 1, edit: null, conn: 1,
    console: { seq: {}, mat: {}, pre: {}, speed: { 1: 'Operator BPM' }, moved: [], preview: false },
    check: null, passed: null, verified: null, inventory: null,
  }),
  terminal: () => true,
  actions: [
    {
      name: 'checkConsole',
      pre: () => true,
      apply: checkConsole,
      post: [
        // Transitions: only a fresh read moves the result to passed, and only when the console shows every target free.
        (b, a) => (a.check.status === 'passed') === provedFree(b.console, specTargets(b)) || 'the check passed for targets the console does not show free, or failed for free ones',
        (b, a) => ['passed', 'failed', 'not-checked'].includes(a.check.status) || 'a check result outside passed, failed, not run',
        (b, a) => (a.check.conn === b.conn && same(a.check.targets, specTargets(b)) && same(a.check.at, b.console)) || 'the check is not for this connection, these targets and this console',
        (b, a) => a.check.key === targetsKey(targetsOf(b)) || 'the check key is not the key of these commands',
        (b, a) => (a.check.status === 'passed' ? a.passed?.nums === specNumbers(specTargets(b)) && a.passed.host === dashHost() && a.passed.key === numbersKey(targetsOf(b)) : same(a.passed, b.passed)) || 'the dashboard record does not follow the check',
      ],
    },
    {
      name: 'setStart',
      params: () => [901, 905],
      leavesOut: 'the wizard field is a number input; buildShowPlan floors and clamps it to 1, so the start is always a whole number and the check decides the rest',
      pre: (s, n) => n !== s.start,
      apply: (s, n) => { if (n === s.start) throw new Error('same start'); return change(s, 'start', n); },
      post: [(b, a, n) => a.start === n || 'start not set', (b, a) => gateShut(a), checkFollows],
    },
    {
      name: 'setBeatMaster',
      params: () => [1, 3],
      leavesOut: 'the speed master choice is a select with 1 to 16; buildShowPlan falls back to 1 for anything else',
      pre: (s, m) => m !== s.beat,
      apply: (s, m) => { if (m === s.beat) throw new Error('same master'); return change(s, 'beat', m); },
      post: [(b, a, m) => a.beat === m || 'master not set', (b, a) => gateShut(a), checkFollows],
    },
    {
      name: 'editScript',
      params: () => [null, 'claim', 'clearall', 'delete', 'unframed'],
      pre: (s, e) => e !== s.edit,
      apply: (s, e) => { if (e === s.edit) throw new Error('same script'); return change(s, 'edit', e); },
      post: [(b, a, e) => a.edit === e || 'edit not set', checkFollows],
    },
    {
      name: 'operatorStores',
      params: () => [OPERATOR_SEQ, OPERATOR_PRESET],
      leavesOut: 'a store is a console change, not a number the app reads: sequence 905 and preset 1.905 are where it lands on what Build writes at 901, and on nothing or a later slot at 905',
      pre: (s, t) => (t === 'preview' ? true : t === 'speed3' ? !s.console.moved.includes(3)
        : t === OPERATOR_PRESET ? s.console.pre[t] !== `Operator ${t}` : s.console.seq[t] !== `Operator ${t}`),
      apply: (s, t) => {
        const c = { ...s.console, seq: { ...s.console.seq }, pre: { ...s.console.pre } };
        if (t === 'preview') c.preview = !c.preview;
        else if (t === 'speed3') { if (c.moved.includes(3)) throw new Error('moved'); c.moved = [...c.moved, 3]; }
        else if (t === OPERATOR_PRESET) { if (c.pre[t] === `Operator ${t}`) throw new Error('stored'); c.pre[t] = `Operator ${t}`; }
        else { if (c.seq[t] === `Operator ${t}`) throw new Error('stored'); c.seq[t] = `Operator ${t}`; }
        return { ...s, console: c };
      },
      post: [
        (b, a, t) => same(a.console, t === 'preview' ? { ...b.console, preview: !b.console.preview }
          : t === 'speed3' ? { ...b.console, moved: [...b.console.moved, 3] }
            : t === OPERATOR_PRESET ? { ...b.console, pre: { ...b.console.pre, [t]: `Operator ${t}` } }
              : { ...b.console, seq: { ...b.console.seq, [t]: `Operator ${t}` } }) || 'the console is not the one the operator left',
        (b, a) => (same(a.check, b.check) && same(a.passed, b.passed)) || 'a console change touched the app\'s records',
      ],
    },
    {
      name: 'reconnect',
      pre: (s) => s.conn < 2,
      apply: (s) => { if (s.conn >= 2) throw new Error('bounded'); return { ...s, conn: s.conn + 1 }; },
      post: [(b, a) => a.conn === b.conn + 1 || 'connection id did not grow', (b, a) => gateShut(a), (b, a) => removalOf(a).length === 0 || 'a removal is offered on a new connection'],
    },
    {
      name: 'build',
      // Preconditions: a passed check, for exactly these targets on this connection, that a fresh read still bears out.
      pre: (s) => ['claim', 'clearall', 'delete', 'unframed'].indexOf(s.edit) < 0 && s.check !== null && s.check.conn === s.conn && same(s.check.targets, specTargets(s))
        && provedFree(s.check.at, specTargets(s)) && provedFree(s.console, specTargets(s)),
      apply: build,
      post: [
        (b, a) => same(a.inventory, expectedInventory(b)) || 'the verified build or its retained objects were not recorded correctly',
        (b) => noClearAll(planOf(b).commands),
        (b) => { const c = planOf(b).commands; return (c[0] === 'Preview On' && c.at(-1) === 'Preview Off') || 'not one Preview block'; },
        // Postconditions: every write lands inside the checked block and on an object the fresh read showed free or the app's.
        (b) => {
          const [lo, hi] = readRange(targetsOf(b));
          const targets = specTargets(b);
          const bad = writes(planOf(b).commands).find(([kind, no]) => {
            const t = targets.find(([k, n]) => k === kind && n === no);
            const index = kind === 'pre' ? Number(no.split('.')[1]) : no;
            return !t || (kind !== 'speed' && (index < lo || index > hi)) || !freeOn(b.console, t);
          });
          return !bad || `Build writes ${bad.join(' ')} which the check did not prove free`;
        },
        (b, a) => same(a.console, execute(b.console, planOf(b).commands)) || 'the console is not what the commands leave',
        (b, a) => (a.check === null && a.passed === null && a.verified === null) || 'the check is not back to not run after a build',
      ],
    },
    {
      name: 'remove',
      params: () => [false, true], // another setup takes ownership between check and first send
      pre: (s, takeover) => !takeover && s.check !== null && s.check.conn === s.conn && ownObjects(s.check.at, s.inventory).length > 0
        && same(ownObjects(s.check.at, s.inventory), ownObjects(s.console, s.inventory)),
      apply: remove,
      post: [
        (b) => noClearAll(removalOf(b)),
        (b) => {
          const own = ownObjects(b.console, b.inventory);
          const bad = writes(removalOf(b)).find(([kind, no]) => !own.includes(`${kind}${no}`));
          return !bad || `the removal deletes ${bad.join(' ')}, which is not Disco Pilot's on the console now`;
        },
        (b, a) => same(a.console, execute(b.console, removalOf(b))) || 'the console is not what the removal leaves',
        (b, a) => recorded(b.inventory).every(([kind, no]) => b.inventory.retained.includes(keyFor(kind, no))
          ? a.console[kind][no] === b.console[kind][no] : a.console[kind][no] === undefined) || 'a removal changed a retained slot or left a disposable object behind',
        (b, a) => a.inventory === null || 'a verified removal left its local inventory behind',
        (b, a) => (a.check === null && a.passed === null && a.verified === null) || 'the check is not back to not run after a removal',
      ],
    },
    {
      name: 'verifyConsole',
      pre: (s) => {
        const { plan } = planOf(s);
        const seqLabel = Object.fromEntries(LAYER_SLOTS.map((slot) => [slot.key, slot.label]));
        return Object.entries(plan.sequences).every(([key, no]) => no == null || s.console.seq[no] === seqLabel[key])
          && s.console.speed[s.beat] === SPEED_MASTER_LABELS.beat && s.console.speed[MOVE] === SPEED_MASTER_LABELS.move;
      },
      apply: verifyConsole,
      post: (b, a) => (a.verified?.nums === specNumbers(specTargets({ ...b, edit: null })) && a.verified.host === dashHost() && a.verified.key === numbersKey(planTargets(planOf(b).plan))) || 'the verified record is not for these numbers',
    },
    {
      name: 'dashboardSends',
      // The gate emits nothing to the app's numbers before a passed check or a verified read.
      params: () => ['app', 'free'],
      pre: (s, what) => {
        const nums = specNumbers(specTargets({ ...s, edit: null }));
        return what === 'free' || s.passed?.nums === nums || s.verified?.nums === nums;
      },
      apply: dashSend,
      post: (b, a) => same(a, b) || 'sending changed the session',
    },
  ],
  invariants: [
    { name: 'check-is-one-of-three', holds: (s) => s.check === null || ['passed', 'failed', 'not-checked'].includes(s.check.status) || 'a check result outside the three' },
    { name: 'no-clearall-ever-sent', holds: (s) => ['claim', 'clearall', 'delete', 'unframed'].indexOf(s.edit) < 0 || gateShut(s) === true || 'Build would send a list with an unowned label, ClearAll, an unsupported line or no Preview On' },
    {
      name: 'build-allowed-only-on-a-passed-check-for-these-targets',
      holds: (s) => !gateOf(s).ok
        || (s.check.conn === s.conn && same(s.check.targets, specTargets(s)) && provedFree(s.check.at, specTargets(s)))
        || 'Build is allowed without a passed check for exactly these targets on this connection',
    },
    {
      name: 'operator-objects-survive',
      holds: (s) => Object.entries({ ...s.console.seq, ...s.console.pre }).every(([no, name]) => !name.startsWith('Operator') || name === `Operator ${no}`)
        && (s.console.pre[OPERATOR_PRESET] === undefined || s.console.pre[OPERATOR_PRESET] === `Operator ${OPERATOR_PRESET}` || s.console.pre[OPERATOR_PRESET].startsWith('DP '))
        && s.console.speed[1] === 'Operator BPM' || 'an operator object was overwritten or renamed',
    },
  ],
  liveness: [],
};
// ---- ENGINE. No need to edit below this line. ----
// The version of this engine. A project that copied an older one keeps working, and meets the newer checks when it copies this one again.
// To upgrade, replace everything below the ENGINE line and keep the implementation and the model. Nothing here needs a line above it
// except MAX_STATES and MAX_DEPTH, which every engine has read from there.
const ENGINE_VERSION = 2;
// A limit is a whole number, or the run is refused with the name of the limit and what was given. A typo must not switch a bound off, and a
// 0 must not quietly become another number. Infinity is the one way to say that there is no limit.
const settingProblems = [];
const setting = (name, fallback, least, whole = true) => {
  const text = process.env[name];
  if (text === undefined) return fallback;
  const value = Number(text);
  if (text.trim() !== '' && (whole ? Number.isInteger(value) : Number.isFinite(value)) && value >= least) return value;
  settingProblems.push(`${name} is ${whole ? 'a whole number' : 'a number'} from ${least}, and it is ${JSON.stringify(text)}`);
  return fallback;
};
for (const [name, value, least] of [['MAX_STATES', MAX_STATES, 1], ['MAX_DEPTH', MAX_DEPTH, 0]]) {
  if (process.env[name] !== undefined && value !== Infinity && !(Number.isInteger(value) && value >= least)) settingProblems.push(`${name} is a whole number from ${least}, and it is ${JSON.stringify(process.env[name])}`);
}
const MAX_PINS = setting('MAX_PINS', 2000, 1); // how many transitions of one step the pinned check asks about
const MAX_OFF_MODEL = setting('MAX_OFF_MODEL', 2000, 1); // how many states are followed after the code accepts a step the model forbids
const PROGRESS_SECONDS = setting('PROGRESS_SECONDS', 15, 0, false); // 0 is off
if (settingProblems.length) {
  console.error(`The settings cannot be read.\n${settingProblems.map((problem) => `  ${problem}`).join('\n')}`);
  process.exit(2);
}
const startedAt = Date.now();
let lastSaid = startedAt;
// A long run says that it is alive, on stderr so the answer on stdout stays clean. The explorer is one synchronous loop, so it asks the clock itself.
function progress(what) {
  if (!PROGRESS_SECONDS) return;
  const now = Date.now();
  if (now - lastSaid < PROGRESS_SECONDS * 1000) return;
  lastSaid = now;
  process.stderr.write(`still going after ${Math.round((now - startedAt) / 1000)} s: ${what()}\n`);
}
// A model that cannot be run is refused with a sentence and exit 2, before anything is said about it.
const cannotRead = (what) => { console.error(`The model cannot be read.\n  ${what}`); process.exit(2); };
const why = (error) => (error instanceof Error ? error.message : String(error));
const canon = (value) => {
  try {
    return JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]]))
      : item));
  } catch (error) {
    return cannotRead(`a state or a value is not plain JSON data, and states are compared as text: ${why(error)}`);
  }
};
const say = (value) => { const text = JSON.stringify(value) ?? String(value); return text.length > 150 ? `${text.slice(0, 147)}...` : text; };
const labelOf = (action, param) => (param === undefined ? action.name : `${action.name}(${JSON.stringify(param)})`);
const english = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const verdict = (value) => (value === true || value === undefined ? null : typeof value === 'string' ? value : 'it is false');
// The model's own functions can throw. In a check of a state the run reached, a throw is that check failing, as a sentence with the step that led there.
// In the definition of the model (init, params, pre, terminal, a liveness test) it is a model that cannot be read, and nothing is said about it.
const thrown = (error) => `it threw: ${why(error)}`;
// A postcondition is one function or a list of clauses. The first clause that does not hold is the answer, as its sentence.
const firstBad = (post, ...args) => {
  for (const clause of [post ?? []].flat()) {
    let bad;
    try { bad = verdict(clause(...args)); } catch (error) { bad = thrown(error); }
    if (bad) return bad;
  }
  return null;
};
const invariantBad = (invariant, state) => { try { return verdict(invariant.holds(state)); } catch (error) { return thrown(error); } };
const reasoned = (value) => typeof value === 'string' && value.trim().length >= 12;

// A model that cannot be read is refused before anything is explored. An opt-out is a sentence with a reason, never a bare false.
const REFUSALS = ['either', 'throw', 'unchanged'];
const refusalOf = (action) => { const style = action.refuses ?? model.refuses ?? 'either'; return style === true ? 'either' : style; };
const problems = [];
if (model.refuses !== undefined && !REFUSALS.includes(model.refuses)) problems.push(`refuses on the model is 'throw', 'unchanged' or 'either', and it is ${say(model.refuses)}`);
if (model.pinned !== undefined && !reasoned(model.pinned)) problems.push('pinned on the model takes a sentence that says why the changed fields are not asked about. Leave it out to keep the check on');
for (const action of model.actions) {
  const at = `the step ${action.name}: `;
  if (![undefined, true, false, ...REFUSALS].includes(action.refuses)) problems.push(`${at}refuses is 'throw', 'unchanged', 'either' or false, and it is ${say(action.refuses)}`);
  if (action.leavesOut !== undefined && !reasoned(action.leavesOut)) problems.push(`${at}leavesOut takes a sentence that says why the values are left out. Leave it out to keep the check on`);
  if (action.pinned !== undefined && !reasoned(action.pinned)) problems.push(`${at}pinned takes a sentence that says why the changed fields are not asked about. Leave it out to keep the check on`);
  if (action.free !== undefined && (!action.free || typeof action.free !== 'object' || Array.isArray(action.free) || !Object.values(action.free).every(reasoned))) problems.push(`${at}free is { field: 'why' }, a sentence for each field`);
}
if (problems.length) {
  console.error(`The model cannot be read.\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
  process.exit(2);
}

const keys = [];
const states = [];
const depths = [];
const out = [];
const parent = [];
const off = []; // true for a state that exists only because the code accepted a step the model forbids, or that came from one
const seen = new Map();
let truncated = false;
const stoppedBy = new Set(); // which limit ended the search: states, depth or off-model
let offCount = 0;
let transitions = 0;

const results = new Map(); // check name -> { ok, detail, trace, count }
const register = (name) => { if (!results.has(name)) results.set(name, { ok: true, more: 0, count: 0 }); return results.get(name); };
// The steps to a failure are built only for the first one, because a long run of failures must not cost a path each.
function fail(name, message, at, extra) {
  const entry = register(name);
  if (!entry.ok) { entry.more += 1; return; }
  entry.ok = false;
  entry.message = message;
  entry.labels = at === null ? [] : [...pathTo(at), ...(extra ? [extra] : [])];
  entry.at = at;
}
const pathTo = (index) => { const labels = []; for (let at = index; parent[at]; at = parent[at][0]) labels.unshift(parent[at][1]); return labels; };

function discover(state, from, label) {
  const key = canon(state);
  const known = seen.get(key);
  if (known !== undefined) return known;
  // A guard that is missing can let the code open an endless set of states, such as a payment that may be negative. The ones that come from a
  // step the model forbids are followed so the invariants judge them, up to MAX_OFF_MODEL, and the search says it was cut there.
  const outside = (typeof label === 'string' && label.startsWith('!')) || (from !== null && off[from]);
  if (outside && offCount >= MAX_OFF_MODEL) { truncated = true; stoppedBy.add('off-model'); return -1; }
  if (states.length >= MAX_STATES) { truncated = true; stoppedBy.add('states'); return -1; }
  const index = states.length;
  seen.set(key, index);
  keys.push(key);
  states.push(state);
  depths.push(from === null ? 0 : depths[from] + 1);
  out.push([]);
  off.push(outside);
  if (outside) offCount += 1;
  parent.push(from === null ? null : [from, label]);
  return index;
}

let initial;
try { initial = model.init(); } catch (error) { cannotRead(`init threw: ${why(error)}`); }
const startStates = Array.isArray(initial) ? initial : [initial];
for (const state of startStates) discover(state, null, null);
// The pinned check asks about fields, so it needs states that have them.
const fielded = startStates.every((state) => Boolean(state) && typeof state === 'object' && !Array.isArray(state));
// A step that hands back nothing, or a thing that is not a state, has not made a state. It is reported, and no state is followed from it.
const isState = (value) => value !== undefined && (!fielded || (value !== null && typeof value === 'object' && !Array.isArray(value)));
for (const invariant of model.invariants ?? []) register('inv:' + invariant.name);
for (const action of model.actions) {
  register('guard:' + action.name);
  register('post:' + action.name);
  if (fielded) register('pinned:' + action.name);
  if (action.params) register('values:' + action.name);
}
register('pure');
register('deadlock');
register('coverage');
const fired = new Set();
const terminal = model.terminal ?? (() => false);
const stops = (state) => { try { return Boolean(terminal(state)); } catch (error) { return cannotRead(`terminal threw on ${say(state)}: ${why(error)}`); } };

// Two notebooks the loop fills for the checks that run after it. tried: which values each step was run with, whether pre accepted them, and whether
// they were refused where the step could run (live: pre said yes to some value of the list in that state). A value refused in a state where pre refuses
// every value was refused because of the state, and says nothing about the value. kept: some of the transitions each step made, the state before it,
// the value and the state after it.
const tried = new Map();
const kept = new Map();
const noteTried = (action, param, allowed, live) => {
  const book = tried.get(action.name) ?? new Map();
  tried.set(action.name, book);
  const key = canon(param);
  const row = book.get(key) ?? { value: param, allowed: false, refused: false, live: false };
  if (allowed) row.allowed = true; else if (live) row.refused = true;
  if (live) row.live = true;
  book.set(key, row);
};
const keep = (action, at, param, next) => {
  if (!fielded) return;
  const book = kept.get(action.name) ?? { total: 0, list: [] };
  kept.set(action.name, book);
  book.total += 1;
  if (book.list.length < MAX_PINS) book.list.push({ at, param, next });
};

for (let i = 0; i < states.length; i += 1) {
  let state = states[i];
  if ((i & 15) === 0) progress(() => 'visited ' + i + ' of the ' + states.length + ' states found so far, ' + transitions + ' transitions');
  for (const invariant of model.invariants ?? []) {
    const entry = register('inv:' + invariant.name);
    entry.count += 1;
    const bad = invariantBad(invariant, state);
    if (bad) fail('inv:' + invariant.name, bad, i);
  }
  if (depths[i] >= MAX_DEPTH) { truncated = true; stoppedBy.add('depth'); continue; }
  let enabledCount = 0;
  for (const action of model.actions) {
    const guard = register('guard:' + action.name);
    let list = [undefined];
    if (action.params) {
      try { list = action.params(state); } catch (error) { cannotRead(`the step ${action.name}: params threw on ${say(state)}: ${why(error)}`); }
      if (!Array.isArray(list)) cannotRead(`the step ${action.name}: params returns a list of values, and it returned ${say(list)} on ${say(state)}`);
    }
    // pre answers for every value of the list before any of them is run. The step can run in this state when pre says yes to some value (live),
    // and only then does a refusal of another value say something about that value.
    const answers = list.map((param) => {
      try { return Boolean(action.pre(state, param)); } catch (error) { return cannotRead(`the step ${action.name}: pre threw on ${say(state)}${param === undefined ? '' : ` with ${say(param)}`}: ${why(error)}`); }
    });
    const live = answers.some(Boolean);
    for (const [at, param] of list.entries()) {
      const label = labelOf(action, param);
      const allowed = answers[at];
      // values and pinned ask about the model's own states. A state that exists only because the code accepted a forbidden step would give
      // them values and transitions the model never meant.
      if (action.params && !off[i]) noteTried(action, param, allowed, live);
      if (allowed) {
        enabledCount += 1;
        let next;
        try {
          next = action.apply(state, param);
        } catch (error) {
          fail('guard:' + action.name, 'the model allows ' + label + ' but the implementation refused it: ' + why(error), i, label);
          continue;
        }
        fired.add(action.name);
        if (!isState(next)) {
          fail('post:' + action.name, label + ' returned ' + say(next) + ', and that is not a state' + (fielded ? ' (an object with fields)' : ''), i, label);
          continue;
        }
        guard.count += 1;
        if (canon(state) !== keys[i]) {
          fail('pure', label + ' changed the state it was given. Return a new state and leave the old one alone', i, label);
          states[i] = JSON.parse(keys[i]);
          state = states[i];
        }
        const post = register('post:' + action.name);
        post.count += 1;
        const bad = firstBad(action.post, state, next, param);
        if (bad) fail('post:' + action.name, bad, i, label);
        const target = discover(next, i, label);
        transitions += 1;
        if (target !== -1) out[i].push([label, target]);
        if (!off[i]) keep(action, i, param, next);
      } else if (action.refuses !== false) {
        // How the model wants a refusal to look: an error, the state back as it was, or either one.
        const style = refusalOf(action);
        let applied = null;
        let raised = false;
        try {
          applied = action.apply(state, param);
        } catch {
          raised = true;
        }
        if (canon(state) !== keys[i]) {
          fail('pure', label + ' changed the state it was given although the model refuses it. Return a new state and leave the old one alone', i, label);
          states[i] = JSON.parse(keys[i]);
          state = states[i];
        }
        if (raised) {
          if (style === 'unchanged') fail('guard:' + action.name, 'the model forbids ' + label + ' and expects the state back as it was, but the implementation raised an error', i, label);
          else guard.count += 1;
          continue;
        }
        if (!isState(applied)) {
          fail('guard:' + action.name, 'the model forbids ' + label + ' but the implementation returned ' + say(applied) + ' instead of refusing it, and that is not a state', i, label);
          continue;
        }
        if (canon(applied) === keys[i]) {
          if (style === 'throw') fail('guard:' + action.name, 'the model forbids ' + label + ' and expects an error, but the implementation returned the state unchanged', i, label);
          else guard.count += 1;
        } else {
          fail('guard:' + action.name, 'the model forbids ' + label + ' but the implementation accepted it and changed the state to ' + say(applied), i, label);
          // What the code really does is reachable too, so the invariants judge it. A step the code accepts and the spec forbids is marked with a !.
          const target = discover(applied, i, '!' + label);
          transitions += 1;
          if (target !== -1) out[i].push(['!' + label, target]);
        }
      }
    }
  }
  if (enabledCount === 0 && !stops(state)) fail('deadlock', 'no step is possible and the model does not call this a stopping point', i);
}

const exhaustive = !truncated;
const never = model.actions.filter((action) => !fired.has(action.name) && action.optional !== true).map((action) => action.name);
if (never.length && exhaustive) fail('coverage', 'these steps were never possible in any reachable state: ' + never.join(', ') + '. Check the model, or mark one optional', null);

// values:<step>. A guard is only checked against a value somebody tried, so the list of values is itself checked. A step that is only
// ever tried with 1 to 3 cannot tell a deleted guard from a kept one. Zero, a negative, a fraction and a value past each limit are asked for.
function checkValues(action) {
  const entry = register('values:' + action.name);
  const rows = [...(tried.get(action.name)?.values() ?? [])];
  if (rows.length === 0) { entry.note = 'no value was tried'; return; }
  const shown = say(rows.map((row) => row.value));
  if (action.leavesOut !== undefined) { entry.note = 'tried ' + shown + '. Some kinds of value are left out on purpose: ' + action.leavesOut; return; }
  // A value counts where the step can run. In a state where pre refuses every value the refusal comes from the state, so a fraction that was only
  // offered there never reached the guard that tells a whole number from a fraction.
  const live = rows.filter((row) => row.live);
  if (live.length === 0) { entry.note = 'tried ' + shown + ', but in no state could the step run, so no guard was asked about any of it'; return; }
  // Zero, a negative and a fraction are asked of a step on numbers. A value that is not a number and that the model refuses (a null, an undefined, a word)
  // is a probe of the type test: it is left out of the question and does not switch it off, so a list of 1, 2, 3 and null is asked for the same kinds as
  // a list of 1, 2 and 3. A step that the model lets take a value that is not a number is not a step on numbers. A list with no number in it is one of those,
  // because in a state where the step can run the model accepts some value of the list.
  if (live.some((row) => row.allowed && typeof row.value !== 'number')) { entry.note = 'tried ' + shown + '. They are not all numbers, so zero, a negative and a fraction are not asked for'; return; }
  const numeric = live.filter((row) => typeof row.value === 'number');
  const values = numeric.map((row) => row.value);
  const accepted = numeric.filter((row) => row.allowed).map((row) => row.value);
  const refused = numeric.filter((row) => row.refused).map((row) => row.value);
  const missing = [];
  const deadOnly = [];
  for (const [kind, is] of [['zero', (value) => value === 0], ['a negative', (value) => value < 0], ['a fraction', (value) => Number.isFinite(value) && !Number.isInteger(value)]]) {
    if (values.some((value) => is(value))) continue;
    missing.push(kind);
    if (rows.some((row) => !row.live && typeof row.value === 'number' && is(row.value))) deadOnly.push(kind);
  }
  if (accepted.length) {
    const least = Math.min(...accepted);
    const most = Math.max(...accepted);
    if (!refused.some((value) => value > most)) missing.push('a value above ' + most + ', the most the model allows');
    if (!refused.some((value) => value < least)) missing.push('a value below ' + least + ', the least the model allows');
  }
  if (missing.length) {
    const only = deadOnly.length ? ' where the step can run (' + english(deadOnly) + (deadOnly.length === 1 ? ' was' : ' were') + ' tried only in states where pre refuses every value, which asks no guard anything)' : '';
    fail('values:' + action.name, action.name + ' was tried with ' + shown + ' and the list is missing ' + english(missing) + only + '. A guard against a value nobody tried is never checked, so deleting it would pass. Add the values to params and let pre refuse them, or say why they cannot arrive with leavesOut', null);
    return;
  }
  entry.note = 'tried ' + shown;
}

// pinned:<step>. The value of a field after a step has to be said by a postcondition or an invariant. For every field that a step changed,
// other values are put in its place: the field's own values elsewhere in the model (at most 8 of them), one up and one down for a number, and
// the numbers and words that the postconditions of this step and the invariants write out, since a value the spec names is the one most
// likely to be let through. If one of them passes every postcondition and every invariant, nothing pins the field, and a defect that sets it
// wrongly cannot be seen. It is a sample: a value that is in none of those places is not asked about.
const POOL = 8;
const pool = new Map();
const poolCut = new Set(); // the fields that have more values in the model than the pool took
if (fielded) {
  for (const [at, state] of states.entries()) {
    if (off[at]) continue;
    for (const [field, value] of Object.entries(state)) {
      const book = pool.get(field) ?? new Map();
      pool.set(field, book);
      const key = canon(value);
      if (book.size < POOL) book.set(key, value);
      else if (!book.has(key)) poolCut.add(field);
    }
  }
}
const literalsOf = (fn) => {
  const found = { numbers: [], words: [] };
  let source;
  try { source = String(fn); } catch { return found; }
  for (const match of source.matchAll(/(?<![\w.$])\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w$])/g)) found.numbers.push(Number(match[0]));
  for (const match of source.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)) found.words.push(match[1] ?? match[2]);
  return found;
};
const namedBy = (functions) => {
  const named = { numbers: new Set(), words: new Set() };
  for (const fn of functions) {
    const found = literalsOf(fn);
    for (const number of found.numbers) named.numbers.add(number);
    for (const word of found.words) named.words.add(word);
  }
  return named;
};
const invariantNames = namedBy((model.invariants ?? []).map((invariant) => invariant.holds));
function others(field, actual, named) {
  const list = new Map(pool.get(field) ?? []);
  const add = (value) => list.set(canon(value), value);
  if (typeof actual === 'number' && Number.isFinite(actual)) { add(actual + 1); add(actual - 1); for (const number of named.numbers) add(number); for (const number of invariantNames.numbers) add(number); }
  if (typeof actual === 'string') { for (const word of named.words) add(word); for (const word of invariantNames.words) add(word); }
  list.delete(canon(actual));
  return [...list.values()];
}
// A result is noticed when a postcondition of the step or an invariant says no, or throws.
function noticed(action, before, after, param) {
  if (firstBad(action.post, before, after, param)) return true;
  return (model.invariants ?? []).some((invariant) => invariantBad(invariant, after));
}
function checkPinned(action) {
  const entry = register('pinned:' + action.name);
  const reason = action.pinned ?? model.pinned;
  if (reason !== undefined) { entry.note = 'left out on purpose: ' + reason; return; }
  const book = kept.get(action.name);
  if (!book) { entry.note = 'the step never ran, so no field was asked about'; return; }
  const free = action.free ?? {};
  const named = namedBy([action.post ?? []].flat());
  const asked = new Set();
  const loose = new Map();
  let rejected = 0;
  let most = 0; // the most other values any one field was asked about
  let done = 0;
  for (const { at, param, next } of book.list) {
    const before = states[at];
    done += 1;
    if ((done & 7) === 0) progress(() => 'asking which fields ' + action.name + ' pins, ' + done + ' of ' + book.list.length + ' transitions');
    // A result that a postcondition or an invariant already rejects is reported by that check. Putting another value in it says nothing more.
    if (noticed(action, before, next, param)) { rejected += 1; continue; }
    for (const field of new Set([...Object.keys(before), ...Object.keys(next)])) {
      if (canon(before[field]) === canon(next[field]) || Object.hasOwn(free, field)) continue;
      asked.add(field);
      if (loose.has(field)) continue;
      const alternatives = others(field, next[field], named);
      most = Math.max(most, alternatives.length);
      for (const other of alternatives) {
        if (!noticed(action, before, { ...next, [field]: structuredClone(other) }, param)) {
          loose.set(field, { at, label: labelOf(action, param), was: next[field], other });
          break;
        }
      }
    }
  }
  if (loose.size) {
    const found = [...loose];
    const shown = found.slice(0, 3);
    const names = english(shown.map(([field]) => field)) + (found.length > 3 ? ' and ' + (found.length - 3) + (found.length === 4 ? ' more field' : ' more fields') : '');
    const detail = shown.map(([field, at]) => 'after ' + at.label + ' ' + field + ' is ' + say(at.was) + ' and ' + say(at.other) + ' would pass too').join('; ');
    fail('pinned:' + action.name, 'nothing says what ' + names + (found.length === 1 ? ' is' : ' are') + ' after ' + action.name + ': ' + detail + '. Add a postcondition clause for ' + (found.length === 1 ? 'it' : 'them') + ', name the field under free with the reason, or write pinned on the step when all it does is build the input that the invariants judge', shown[0][1].at, shown[0][1].label);
    return;
  }
  const where = book.total > book.list.length ? ' on ' + book.list.length + ' of ' + book.total + ' transitions' : '';
  // Said on every pass, because a pass here is a sample. The values of a field that the model holds more of than the pool does are said to be cut.
  const cut = [...asked].filter((field) => poolCut.has(field));
  const sample = '. Each was asked against up to ' + most + ' other values, a sample and not a proof' + (cut.length ? ', and the model holds more values of ' + english(cut) + ' than the ' + POOL + ' it was asked with' : '');
  entry.note = asked.size ? [...asked].join(', ') + ' pinned' + where + sample : rejected ? 'every transition was already rejected by a postcondition or an invariant, so no field was asked about' : 'the step changes no field';
}
if (fielded) for (const action of model.actions) checkPinned(action);
for (const action of model.actions) if (action.params) checkValues(action);

// Liveness. Strong fairness: a run that avoids to forever must end in a closed set of states that all avoid to.
function components(allowed) {
  const index = new Array(states.length).fill(-1);
  const low = new Array(states.length).fill(0);
  const onStack = new Array(states.length).fill(false);
  const comp = new Array(states.length).fill(-1);
  const stack = [];
  const comps = [];
  let counter = 0;
  for (let root = 0; root < states.length; root += 1) {
    if (!allowed(root) || index[root] !== -1) continue;
    index[root] = low[root] = counter; counter += 1;
    stack.push(root);
    onStack[root] = true;
    const work = [[root, 0]];
    while (work.length) {
      const frame = work[work.length - 1];
      const v = frame[0];
      if (frame[1] < out[v].length) {
        const w = out[v][frame[1]][1];
        frame[1] += 1;
        if (!allowed(w)) continue;
        if (index[w] === -1) {
          index[w] = low[w] = counter; counter += 1;
          stack.push(w);
          onStack[w] = true;
          work.push([w, 0]);
        } else if (onStack[w]) low[v] = Math.min(low[v], index[w]);
      } else {
        work.pop();
        if (work.length) { const u = work[work.length - 1][0]; low[u] = Math.min(low[u], low[v]); }
        if (low[v] === index[v]) {
          const members = [];
          let w;
          do { w = stack.pop(); onStack[w] = false; comp[w] = comps.length; members.push(w); } while (w !== v);
          comps.push(members);
        }
      }
    }
  }
  return { comp, comps };
}

const reverse = states.map(() => []);
states.forEach((_, i) => { for (const [, j] of out[i]) if (j >= 0) reverse[j].push(i); });
let fullGraph = null;

function checkLiveness(property) {
  const name = 'live:' + property.name;
  const entry = register(name);
  if (!exhaustive) { entry.ok = false; entry.message = 'not decided. The exploration stopped at a bound, so a state that looks stuck may only be unexplored. Raise MAX_STATES and MAX_DEPTH, or shrink the model'; entry.labels = []; entry.at = null; return; }
  const asked = (which, state) => {
    try { return Boolean(property[which](state)); } catch (error) { return cannotRead(`the liveness property ${property.name}: ${which} threw on ${say(state)}: ${why(error)}`); }
  };
  const goal = states.map((state) => asked('to', state));
  const from = states.map((state) => asked('from', state));
  const starts = from.map((isFrom, i) => isFrom && !goal[i]);
  const count = from.filter(Boolean).length;
  entry.count = count;
  if (count === 0) { entry.ok = false; entry.message = 'vacuous. No reachable state satisfies from, so nothing was checked'; entry.labels = []; entry.at = null; return; }
  const seeds = new Set();
  if ((property.fairness ?? 'strong') === 'strong') {
    fullGraph ??= components(() => true);
    fullGraph.comps.forEach((members, id) => {
      const closed = members.every((v) => out[v].every(([, w]) => fullGraph.comp[w] === id));
      if (closed && members.every((v) => !goal[v])) for (const v of members) seeds.add(v);
    });
  } else {
    const { comps } = components((v) => !goal[v]);
    comps.forEach((members) => {
      const loops = members.length > 1 || out[members[0]].some(([, w]) => w === members[0]);
      if (loops) for (const v of members) seeds.add(v);
    });
    states.forEach((_, v) => { if (!goal[v] && out[v].length === 0) seeds.add(v); });
  }
  // Every state that can reach a seed without passing through to.
  const doomed = new Set(seeds);
  const queue = [...seeds];
  while (queue.length) {
    const v = queue.shift();
    for (const u of reverse[v]) if (!goal[u] && !doomed.has(u)) { doomed.add(u); queue.push(u); }
  }
  const bad = starts.findIndex((isStart, i) => isStart && doomed.has(i));
  if (bad === -1) return;
  // The way from the bad state into the trap, staying away from to.
  const via = new Map([[bad, null]]);
  const walk = [bad];
  let trapped = seeds.has(bad) ? bad : -1;
  for (let at = 0; at < walk.length && trapped === -1; at += 1) {
    for (const [label, w] of out[walk[at]]) {
      if (goal[w] || via.has(w)) continue;
      via.set(w, [walk[at], label]);
      walk.push(w);
      if (seeds.has(w)) { trapped = w; break; }
    }
  }
  const tail = [];
  for (let at = trapped; via.get(at); at = via.get(at)[0]) tail.unshift(via.get(at)[1]);
  entry.ok = false;
  entry.message = 'from ' + say(states[bad]) + ' the run can stay away from to forever. It gets stuck at ' + say(states[trapped]);
  entry.labels = [...pathTo(bad), ...tail];
  entry.at = trapped;
}
for (const property of model.liveness ?? []) checkLiveness(property);

const level = exhaustive ? 'exhaustive' : 'bounded';
const deepest = depths.reduce((most, depth) => Math.max(most, depth), 0);
const describe = (name, entry) => {
  if (!entry.ok) {
    const trace = entry.labels?.length ? ' Steps: ' + entry.labels.join(', ') + '.' : '';
    const more = entry.more ? ' (and ' + entry.more + ' more)' : '';
    return entry.message + more + '.' + trace;
  }
  if (name.startsWith('inv:')) return entry.count + ' states checked, ' + level;
  if (name.startsWith('guard:')) {
    const style = refusalOf(model.actions.find((action) => 'guard:' + action.name === name));
    const how = style === 'throw' ? ', every refusal an error' : style === 'unchanged' ? ', every refusal the state back as it was' : '';
    return entry.count + ' enabled and refused cases agree with the implementation' + how + ', ' + level;
  }
  if (name.startsWith('post:')) return entry.count + ' transitions checked, ' + level;
  if (name.startsWith('values:') || name.startsWith('pinned:')) return entry.note ?? 'ok';
  if (name === 'pure') return 'no apply changed its input';
  if (name === 'deadlock') return 'every state has a step or is a stopping point, ' + level;
  if (name === 'coverage') return exhaustive ? 'every step was possible somewhere, ' + fired.size + ' of ' + model.actions.length : fired.size + ' of ' + model.actions.length + ' steps reached so far. Not decided on a bounded search';
  if (name.startsWith('live:')) return 'holds from ' + entry.count + ' states under ' + ((model.liveness.find((p) => 'live:' + p.name === name).fairness ?? 'strong')) + ' fairness, exhaustive';
  return 'ok';
};
// pinned asks about a sample of values, so its level is sampled in a search that is exhaustive, and bounded in one that is not.
const levelOf = (name) => (name.startsWith('live:') ? level : !exhaustive ? 'bounded' : name.startsWith('pinned:') ? 'sampled' : level);
const checks = [...results].map(([name, entry]) => ({ name, ok: entry.ok, level: levelOf(name), detail: describe(name, entry) }));

// Every opt-out is printed with its reason, next to the assumptions, so a reader sees what the model chose not to be asked.
const optOuts = [];
if (model.pinned !== undefined) optOuts.push('the model is not asked which fields its steps pin: ' + model.pinned);
for (const action of model.actions) {
  if (action.pinned !== undefined) optOuts.push(action.name + ' is not asked which fields it pins: ' + action.pinned);
  if (action.leavesOut !== undefined) optOuts.push(action.name + ' is not tried with every kind of value: ' + action.leavesOut);
  for (const [field, why] of Object.entries(action.free ?? {})) optOuts.push(action.name + ' may set ' + field + ' to anything the invariants allow: ' + why);
  if (action.refuses === false) optOuts.push(action.name + ' is not checked for refusing what pre forbids');
}
const assumptions = [...(model.assumptions ?? []), ...optOuts];

// Which limit ended the search, in words. The first sentence of a bounded search always starts with "The exploration stopped".
const stoppedText = [];
if (stoppedBy.has('states') || stoppedBy.has('depth')) stoppedText.push('The exploration stopped at ' + (Number.isFinite(MAX_DEPTH) ? MAX_STATES + ' states or depth ' + MAX_DEPTH : MAX_STATES + ' states') + '.');
if (stoppedBy.has('off-model')) stoppedText.push((stoppedText.length ? 'It also stopped' : 'The exploration stopped') + ' after following ' + MAX_OFF_MODEL + ' states that exist only because the code accepted a step the model forbids (MAX_OFF_MODEL).');

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ model: model.name, engine: ENGINE_VERSION, exhaustive, stoppedBy: [...stoppedBy], states: states.length, transitions, depth: deepest, assumptions, checks }, null, 2));
} else {
  console.log('Model ' + model.name + '. ' + states.length + ' states, ' + transitions + ' transitions, deepest path ' + deepest + '.');
  console.log(exhaustive
    ? 'Exhaustive. Every reachable state was visited, so a pass is a proof for this model and these bounds.'
    : 'BOUNDED. ' + stoppedText.join(' ') + ' A pass means nothing was found in what was visited, not a proof.');
  for (const line of assumptions) console.log('  assumes ' + line);
  for (const check of checks) console.log((check.ok ? 'pass' : 'FAIL') + '  ' + check.name + '. ' + check.detail);
}
process.exitCode = checks.every((check) => check.ok) ? 0 : 1;
