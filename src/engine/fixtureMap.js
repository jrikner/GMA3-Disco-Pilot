// Plan view only. MA selection grids belong to a group, not to the world
// coordinate system. Never use them as metres or as evidence for aiming.
const triple = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
const extent = (rows, key) => {
  let lo = Infinity, hi = -Infinity
  for (const p of rows) { lo = Math.min(lo, p[key]); hi = Math.max(hi, p[key]) }
  return {lo, hi, span:hi-lo}
}
const scale = (v, {lo,span}, size) => span ? (v-lo)*size/span : size/2
export const cellKey = member => member.fid+'/'+member.sf

export function fixtureMap(groups) {
  const world = [], bands = [], byName = new Map()
  for (const group of groups) {
    const name = String(group?.maGroupName ?? '').trim()
    const members = group?.evidence?.members
    if (!name || !members?.length || byName.has(name)) continue
    const pins = []
    byName.set(name,pins)
    const hasPatch = members.some(m => triple(m.xyz) && m.xyz.some(n => n !== 0))
    const hasGrid = members.some(m => triple(m.grid) && (m.gridKnown === true || m.grid.some(n => n !== 0)))
    const local = []
    for (const [index,m] of members.entries()) {
      const patch = hasPatch && triple(m.xyz)
      const grid = hasGrid && m.gridKnown !== false && triple(m.grid)
      const source = patch ? 'MA patch' : grid ? 'MA grid' : 'Selection order'
      const coords = patch ? m.xyz : grid ? m.grid : [index,0,0]
      const point = {id:cellKey(m),label:String(m.fid || 'SF '+m.sf),source,coords, x:coords[0],y:coords[1]}
      pins.push(point)
      if (patch) world.push(point)
      else local.push(point)
    }
    if (local.length) bands.push(local)
  }
  // Patch positions share the same origin. Grid-only groups have independent
  // origins. Pack them into separate rows so repeated fixtures remain visible.
  const sections = world.length ? [world,...bands] : bands
  const gridX = extent(bands.flat(),'x')
  const rows = sections.map(points => {
    const y = extent(points,'y')
    const height = points === world ? Math.max(3,Math.sqrt(points.length)) : Math.max(1,y.span+1)
    return {points,y,height}
  })
  const total = rows.reduce((sum,r) => sum+r.height,0)
  let top = 0
  for (const {points,y,height} of rows) {
    const x = points === world ? extent(points,'x') : gridX
    for (const p of points) {
      p.x = 2+scale(p.x,x,96)
      p.y = 100*(top+height-.5-scale(p.y,y,height-1))/total
    }
    top += height
  }
  return byName
}

export function centre(points) {
  const x = extent(points,'x'), y = extent(points,'y')
  return {x:Math.round((x.lo+x.hi)/2), y:Math.round((y.lo+y.hi)/2)}
}

// An import updates the editable stage. It never replaces a frozen build map.
export function importStage(stage, fixtures) {
  const map = fixtureMap(fixtures)
  if (!map.size) return stage
  const updates = Array.from(map, ([name,pins]) => {
    const previous = Object.hasOwn(stage?.groups ?? {},name) ? stage.groups[name] : {}
    return [name,{...previous,position:centre(pins)}]
  })
  return {...stage,groups:{...stage?.groups,...Object.fromEntries(updates)}}
}

export function movePins(pins, position) {
  if (!pins?.length || !position) return []
  const anchor = centre(pins)
  const offset = axis => {
    const {lo,hi} = extent(pins,axis)
    return Math.max(-lo,Math.min(100-hi,position[axis]-anchor[axis]))
  }
  const dx = offset('x'), dy = offset('y')
  return pins.map(p => ({...p,x:p.x+dx,y:p.y+dy}))
}
