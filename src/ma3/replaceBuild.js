import { ownershipLua } from './ownership.js'
import { deskRequest, literal } from './deskRequest.js'
import { allocateBuild } from './allocateBuild.js'
import { replacementCandidates } from './buildInventory.js'
import { checkTargets } from './clobber.js'
import { canonical } from './recipeEvidence.js'

// For planning only. A real, complete read must still pass checkTargets after
// removal, before the first Store. Never hand this projected dump to Send.
export function afterReplacement(dump, rows) {
  const keys = new Set(rows.map(r => r.key))
  return { ...dump,
    seq:dump.seq.filter(s => !keys.has('sequences:' + s.no)),
    seqUsed:dump.seqUsed.filter(n => !keys.has('sequences:' + n)),
    mat:dump.mat?.filter(m => !keys.has('matricks:' + m.no)),
    presets:dump.presets?.filter(p => !keys.has('presets:' + p.pool + '.' + p.no)),
  }
}

export function allocateReviewed(session, dump, selected) {
  // Moving past an unselected slot can move a whole preset block. Never
  // remove a slot that no longer receives the object the operator saw.
  let rows = selected
  for (;;) {
    const allocated = allocateBuild(session, afterReplacement(dump, rows))
    const retained = rows.filter(r => allocated.targets[r.kind].some(t => t.no === r.no && t.label === r.after))
    if (retained.length === rows.length) return { ...allocated, replacements:retained }
    rows = retained
  }
}

export function confirmReplacements(storage, endpoint, dump, targets, selected) {
  const live = replacementCandidates(storage, endpoint, dump, targets)
  if (!selected.length || new Set(selected.map(r => r.key)).size !== selected.length ||
      selected.some(r => !live.some(match => canonical(match) === canonical(r)))) {
    throw Error('A selected object changed or lost its receipt. Check Console again.')
  }
  const free = checkTargets(afterReplacement(dump, selected), targets)
  if (free.status !== 'passed') throw Error(free.problems[0])
}

// Validate the entire selection before removing anything, including indirect
// references through recipe lines. DPRemove then requires zero references,
// a matching ownership stamp and an idle sequence at the point of each delete.
export function replacementLua(dump, rows, preview) {
  if (!rows.length || !dump.show || !dump.user || !dump.profile || !Number.isSafeInteger(dump.poolNo) ||
      dump.poolNo < 1 || typeof preview !== 'boolean') throw Error('Incomplete replacement review.')
  const list = rows.map(r => {
    if (!['Sequence','Preset','MAtricks'].includes(r.type) || !/^[\w-]{1,64}$/.test(r.id) ||
        !/^[a-f0-9]{16}$/.test(r.content) ||
        !(r.type === 'Preset' ? /^(1|2|4|21)\.[1-9]\d{0,3}$/ : /^[1-9]\d{0,3}$/).test(r.no)) {
      throw Error('Invalid replacement object.')
    }
    return '{' + [r.type, r.no, r.id, r.content].map(literal).join(',') + '}'
  })
  return ownershipLua + `
    local function station()
      assert(ctx() and dpShow==${literal(dump.show)} and dpPool.No==${dump.poolNo}
        and CurrentUser().Name==${literal(dump.user)} and CurrentProfile().Name==${literal(dump.profile)},'Programming station changed')
    end
    station()
    local rows={${list.join(',')}}
    local sequences={}
    local checked={}
    for i,r in ipairs(rows) do
      local addr,k=address(r[1],r[2])
      local o=assert(get(addr),addr..' missing')
      assert(not checked[addr] and index():find(r[1]..':'..r[2]..':'..r[3]..',',1,true)
        and content(o)==r[4] and GetVar(vars,k)==stamp(o,r[3],r[1]),addr..' changed or ownership unknown')
      checked[addr]=o
      if r[1]=='Sequence' then
        local ok,msg=DPRemove(r[1],r[2],r[3],true)
        assert(ok and msg=='eligible',addr..' '..msg)
        sequences[o]=true
      end
    end
    for addr,o in pairs(checked) do
      local refs=o:GetReferences()
      assert(type(refs)=='table' and o:HasReferences()==(next(refs)~=nil),addr..' references unknown')
      for _,ref in pairs(refs) do
        for depth=1,8 do
          if not ref or ref:GetClass()=='Sequence' then break end
          ref=ref:Parent()
        end
        assert(sequences[ref],addr..' is used elsewhere. Keep it or select its owning sequences too.')
      end
    end
    if ${!preview} then
      for _,kind in ipairs({'Sequence','Preset','MAtricks'}) do
        for _,r in ipairs(rows) do
          if r[1]==kind then
            station()
            local addr=address(kind,r[2])
            assert(get(addr)==checked[addr],addr..' changed')
            local ok,msg=DPRemove(kind,r[2],r[3],false)
            assert(ok and msg=='removed',addr..' '..msg)
          end
        end
      end
    end
    return '${preview ? 'Reviewed' : 'Cleared'} '..#rows`
}

export async function reviewOnDesk(dump, rows, preview, current) {
  if (!current()) throw Error('Setup changed. Check Console again.')
  const message = await deskRequest(replacementLua(dump, rows, preview), {current, timeoutMs:15000})
  if (message !== (preview ? 'Reviewed ' : 'Cleared ') + rows.length) throw Error('Replacement could not be verified.')
}
