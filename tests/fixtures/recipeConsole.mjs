export function recipeConsole(target, groups) {
  const recipe = structuredClone(target.recipe)
  for (const {parts} of recipe) for(const part of parts) Object.assign(part,{timing:'default',cooked:true})
  let mats=0, lines=0
  for (const { parts } of recipe) for (const part of parts) for (const line of part.lines) {
    if (typeof line.group === 'string') line.group = groups.find(g=>g.name===line.group)?.no
    lines++
    if (line.matricks) mats++
  }
  return {no:target.no,name:target.label,recipe,cues:recipe.length,lines,mats,tracking:false,
    restart:target.label==='DP Movement'?'Current Cue':'First Cue',overridden:'No',priority:['DP Hit','DP Strobe'].includes(target.label)?'High':'LTP',content:'sequence-test'}
}
export function supplyEvidence(dump,targets) {
  dump.groups ||= [{no:2,name:'Key'}]
  for (const target of targets.sequences) {
    const row=dump.seq.find(s=>s.no===target.no)
    if (!target.recipe) target.recipe = Array.from({length:row.cues},(_,i)=>({cue:i+1,parts:[{
      part:0,direct:0,command:'',lines:Array.from({length:row.lines/row.cues},()=>({group:2,preset:targets.presets[0].no,matricks:0}))
    }]}))
    Object.assign(row,recipeConsole(target,dump.groups),{name:row.name})
  }
  for(const item of [...dump.presets,...(dump.mat||[])]) item.content='definition-test'
}
