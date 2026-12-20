import { effectiveGroup, patchKey, presetEvidence, presetProblem } from '../fixtures/routes.js'
import { recommendGroups } from './recommend.js'
import { groupRef } from './commands.js'
import { scriptTargets } from './clobber.js'
import { planTargets } from './sendGate.js'
import { parseScriptText, scriptToText } from './showPlan.js'

// Keep the exact generated program alongside its read-back. Matching names and
// cue counts alone cannot distinguish an old group assignment from a new one.
export function programProblem(plan, session) {
  // Earlier verified scripts stored the same cues with an overwrite option.
  // Compare only. This string is never used as a command source.
  const saved = session.buildInventory?.protectedScript
  const prior = typeof saved === 'string' ? saved.replace(/^(Store (?:Sequence \d+ Cue \d+|MAtricks \d+|Preset \d+\.\d+ \/(?:Global|Universal))) \/Overwrite(?= \/NoConfirmation$|$)/gm, '$1') : null
  if (plan.mode !== 'layers') return 'Build a layered recipe show in Setup before arming.'
  if (Object.values(session.actions || {}).some(value => {
    const command = String(value ?? '').trim()
    return Boolean(command)
  })) return 'This setup has custom commands. Rebuild the recipe show in Setup.'
  if (!plan.script.length || !session.builtAt || !plan.restricted || prior !== scriptToText(plan.script)) {
    return 'Build and verify the current fixture selection in Setup before arming.'
  }
  return ''
}

// Resolve the actual OSC reference against the current show, not just the
// saved selection. A console group can be repatched without a rename.
export function groupProblem(plan, session, dump) {
  if (!plan.restricted) return ''
  if (!Array.isArray(dump?.groups) || !Array.isArray(dump.types)) return 'Read fixture groups and types again.'
  const rows = recommendGroups(dump)
  const evidence = presetEvidence(dump)
  // Re-check held groups too. Their membership can change independently.
  for (const saved of session.fixtureGroups.filter(g=>g.evidence)) {
    const current = rows.filter(r=>r.no===saved.evidence.no)
    if (current.length!==1 || patchKey(saved)!==patchKey(current[0])) return 'Patch changed · '+saved.maGroupName+'. Reimport and review.'
  }
  for (const name of plan.groups) {
    const ref = groupRef(name)
    const numeric = /^Group (\d+)$/.exec(ref)
    const matches = rows.filter(row => numeric ? row.no === Number(numeric[1]) :
      row.name.trim().toLowerCase() === name.trim().toLowerCase())
    const row = matches[0]
    const saved = session.fixtureGroups.find(g => String(g?.maGroupName ?? '').trim() === name)
    const imported = saved?.id
    if (row?.evidence) {
      if (!saved?.evidence || patchKey(saved)!==patchKey(row)) return 'Import '+name+' to check its members and mode.'
      const current = effectiveGroup({...saved,evidence:row.evidence,hazard:row.hazard})
      for (const key of ['dimmer','pt','rgb','colorWheel','zoom','iris','gobo','prism','frost']) {
        if (effectiveGroup(saved).attributes[key] && !current.attributes[key]) return name+' · '+key+' is no longer available on every member.'
      }
      if (current.hazard) return name+' · '+current.hazardReason
      for (const binding of plan.sourceRefs?.[name] || []) {
        const problem = presetProblem(current,binding,evidence)
        if (problem) return problem
        if (evidence[binding]?.m!==session.show?.presetEvidence?.[binding]?.m || JSON.stringify(evidence[binding]?.coverage)!==JSON.stringify(session.show?.presetEvidence?.[binding]?.coverage)) return binding+' changed. Reimport to review.'
      }
    }
    const types = dump.groups.find(g => g.no === row?.no)?.t
    if (matches.length !== 1 || (!row.evidence && row.hazard) || !row.count ||
        (/^ma-\d+$/.test(imported) && row.no !== Number(imported.slice(3))) ||
        !Array.isArray(types) || types.some(([i,n]) => !Number.isInteger(n) || n < 1 ||
          !Array.isArray(dump.types[i-1]?.attrs) || !dump.types[i-1].attrs.length) ||
        types.reduce((a,[,n]) => a+n,0) !== row.count) {
      return 'Group ' + name + ' is ambiguous, incomplete or contains effects devices. Check the patch and import again.'
    }
  }
  return ''
}

export function verificationTargets(plan) {
  if (!plan.restricted) return planTargets(plan)
  const targets = scriptTargets(parseScriptText(scriptToText(plan.script)))
  targets.speedMasters = planTargets(plan).speedMasters.sort((a,b) => a.no - b.no)
  return targets
}
