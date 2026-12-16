import { wadaHex } from './wadaData.js'

export const wadaLabel = number => 'Wada ' + String(number).padStart(3, '0')

function colour(hex) {
  const [r,g,b] = hex.slice(1).match(/../g).map(pair => parseInt(pair,16) / 255)
  const top = Math.max(r,g,b), low = Math.min(r,g,b), delta = top - low
  const l = (top + low) / 2
  const sector = !delta ? 0 : top === r ? (g-b)/delta : top === g ? 2+(b-r)/delta : 4+(r-g)/delta
  return { hex, h:(sector*60+360)%360, s:delta ? 100*delta/(1-Math.abs(2*l-1)) : 0, l:l*100 }
}

export const wadaBook = wadaHex.map((row,i) => ({ number:i+1, colors:row.map(colour) }))

// Artistic starting points, in degrees. Prefer distinct combinations for
// the song foundation and two possible lifts. No study-specific cue numbers.
const targets = {
  techno:    [[218,175],[185,267],[202,5]],
  edm:       [[260,195],[300,185],[220,42]],
  hiphop:    [[38,278],[345,265],[26,210]],
  pop:       [[330,178],[304,50],[8,190]],
  eighties:  [[275,210],[323,190],[267,34]],
  latin:     [[36,9],[9,175],[53,120]],
  rock:      [[210,33],[2,215],[24,340]],
  corporate: [[209,45],[216,180],[39,16]],
}
const distance = (a,b) => Math.abs(((a-b+540)%360)-180)
const near = (a,b) => distance(a.h,b.h) < 30

// Check both the requested swatch and the output mapping. Never silently
// remove a colour from a numbered combination to make it fit.
export function wadaChoices(session, mapColour = c => c) {
  const avoided = session.avoidColors || []
  return wadaBook.map(row => {
    const colors = row.colors.map(mapColour)
    const blocked = [...row.colors,...colors].some(c => !c || avoided.some(a => near(a,c)))
    return { ...row, colors, blocked }
  })
}

function score(colors, pair, preferred, calm) {
  const fit = (c,h) => distance(c.h,h) + (calm ? c.s*.55 : (100-c.s)*.55)
  let best = Infinity
  for (const [i,a] of colors.entries()) for (const [j,b] of colors.entries()) {
    if (i !== j) best = Math.min(best, fit(a,pair[0])+fit(b,pair[1])+(a === b ? 200 : 0))
  }
  const penalty = preferred.length && !colors.some(c => preferred.some(p => near(c,p))) ? 95 : 0
  return best + penalty + (colors.length-2)*9
}

export function assignWada(session, choices) {
  const legal = choices.filter(c => !c.blocked)
  const slots = {}
  if (!legal.length) return slots
  for (const [genre,pairs] of Object.entries(targets)) {
    const number = session.show?.wada?.picks?.[genre]
    const fixed = legal.find(c => c.number === number)
    const used = new Set()
    for (const [index,pair] of pairs.entries()) {
      let best = fixed, cost = Infinity
      if (!best) for (const row of legal) {
        if (used.has(row.number) && used.size < legal.length) continue
        const value = score(row.colors,pair,session.emphasizeColors || [],genre === 'corporate')
        if (!best || value < cost) { cost = value; best = row }
      }
      used.add(best.number)
      const colors = best.colors
      // Rotate a pinned palette for changing emphasis. For auto, start on
      // the closest primary hue so even one group gets a deliberate choice.
      const first = fixed ? index % colors.length : colors.reduce((n,c,i) =>
        distance(c.h,pair[0]) < distance(colors[n].h,pair[0]) ? i : n, 0)
      slots[genre+'-'+(index+1)] = { number:best.number,
        colors:colors.slice(first).concat(colors.slice(0,first)) }
    }
  }
  return slots
}
