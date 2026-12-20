// Recheck at the destination, inside the same Lua invocation as each Cmd.
// A UI preflight alone cannot cover the minutes a multi-part build may take.
// The desk retains one small record for the current Preview block. Later
// labels, cue stores and assignments require the exact object we just made.
function literal(text) {
  return "'" + text.replace(/['"\\\r\n]/g, c => "'..string.char(" + c.charCodeAt(0) + ")..'") + "'"
}

export function createOnlyCommands(show, token, identity) {
  if (!show || !/^[a-zA-Z0-9-]+$/.test(token)) throw Error('A checked show and a build identifier are required.')
  let step = 0
  let sequence = null
  return command => {
    if (command === 'Preview On') {
      sequence = null
      step = 1
      return 'Lua "' + [
        `assert(Root().ManetSocket.Showfile==${literal(show)} and Programmer():Parent().Name~='Preview')`,
        identity ? `assert(CurrentUser().Name==${literal(identity.user)} and CurrentProfile().Name==${literal(identity.profile)})` : '',
        `local g={id='${token}',step=-1,pool=DataPool(),user=CurrentUser(),profile=CurrentProfile(),snap=assert(DPProgramSnapshot)}`,
        identity ? 'g.j=assert(DPBuildJournal) assert(g.j.id==g.id and g.j.pool==g.pool)' : '',
        'DISCOPILOT_ACTIVE_CREATE=g',
        "assert(Cmd('Preview On')=='OK' and Programmer():Parent().Name=='Preview')",
        'g.prog=Programmer() local empty g.state,empty=g.snap() assert(empty) g.step=1',
      ].join(' ') + '"'
    }
    const master = command.match(/^Label Master 3\.(\d+) /)
    const preset = command.match(/^(?:Store|Label) Preset (\d+)\.(\d+) /)
    const mat = command.match(/^(?:Store|Label) MAtricks (\d+)\b/)
    const seq = command.match(/^(?:Store|Label|Set|Assign MAtricks \d+ At) Sequence (\d+)(?: Cue (\d+))?\b/)
    const store = command.startsWith('Store ')
    const lines = []
    if (!step) lines.push(`DISCOPILOT_ACTIVE_CREATE={id='${token}',step=0,pool=DataPool()}`)
    lines.push('local g=DISCOPILOT_ACTIVE_CREATE', `assert(g and g.id=='${token}' and g.step==${step})`, 'g.step=-1',
      `assert(Programmer():Parent().Name=='Preview' and Root().ManetSocket.Showfile==${literal(show)} and DataPool()==g.pool)`)
    if (identity) lines.push('assert(g.user==CurrentUser() and g.profile==CurrentProfile() and g.prog==Programmer() and g.state==g.snap())')
    let path, journal
    if(master) journal="'Speed',"+master[1]
    if(preset) journal="'Preset','"+preset[1]+"."+preset[2]+"'"
    if(mat) journal="'MAtricks',"+mat[1]
    if(seq) journal="'Sequence',"+seq[1]
    if (master) {
      lines.push(`local m=ShowData().Masters.Speed[${master[1]}] local old=m.Name`,
        `assert(m and string.lower(m.Name):gsub('%s','')=='speed${master[1]}' and rawlen(m:GetReferences() or {})==0 and math.abs(m:GetFader({})-50)<0.01)`)
    } else if (preset || seq || mat || store || /^(Label |Assign |Set Sequence )/.test(command)) {
      if (preset) path = `g.pool.PresetPools[${preset[1]}][${preset[2]}]`
      else if (mat) path = `g.pool.MAtricks[${mat[1]}]`
      else if (seq) path = `g.pool.Sequences[${seq[1]}]`
      else throw Error('Unexpected build command.')
      const newObject = store && (!seq || sequence !== seq[1])
      if (newObject) lines.push(`assert(${path}==nil)`)
      else {
        lines.push(`assert(g.obj and g.obj==${path})`)
        if(identity) lines.push(`g.j.check(${journal},g.obj)`)
      }
      if (seq && seq[2] && !newObject) {
        lines.push(`local cue=ObjectList('Sequence ${seq[1]} Cue ${seq[2]}') or {}`)
        lines.push(store ? 'assert(rawlen(cue)==0)' : 'assert(g.cue and cue[1]==g.cue)')
      }
      if (store && seq) sequence = seq[1]
    }
    lines.push(`assert(Cmd(${literal(command)})=='OK')`)
    if (store) {
      lines.push(`g.obj=assert(${path})`)
      if (seq) lines.push(`g.cue=assert(ObjectList('Sequence ${seq[1]} Cue ${seq[2]}')[1])`)
    }
    if(identity && journal) lines.push(`g.j.save(${journal},${master?'m,old':'g.obj'})`)
    if (command === 'EditRecipe') lines.push('g.edit=not g.edit')
    if (identity && command !== 'Preview Off') lines.push('g.state=g.snap()')
    lines.push(`g.step=${++step}`)
    const line = 'Lua "' + lines.join(' ') + '"'
    if (new TextEncoder().encode(line).length > 1200) throw Error('Guarded command too long. Shorten the show or object name.')
    return line
  }
}

// A cancelled UDP batch cannot tell whether a toggle reached the desk. Leave
// ambiguous edits alone. Only unwind a session still held by this exact guard.
export function guardedExit(token) {
  if (!/^[a-zA-Z0-9-]+$/.test(token)) throw Error('Unknown build identifier.')
  return `Lua "local g=DISCOPILOT_ACTIVE_CREATE assert(g and g.id=='${token}' and g.step>0 and Programmer():Parent().Name=='Preview' and g.prog==Programmer() and g.user==CurrentUser() and g.profile==CurrentProfile() and g.state==g.snap()) g.step=-1 if g.edit then assert(Cmd('EditRecipe')=='OK') end assert(Cmd('Preview Off')=='OK')"`
}
