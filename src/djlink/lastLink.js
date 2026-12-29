// The last DJ network and pairing, on this Mac only. Nothing starts from it by itself: it feeds the Resume button.
const KEY = 'disco-pilot.dj-link'
const text = v => typeof v === 'string' && v.length <= 64
const device = v => Boolean(v) && Number.isInteger(v.number) && v.number >= 1 && v.number <= 255 && text(v.address) && text(v.role) &&
  (v.mac == null || text(v.mac)) && (v.name == null || text(v.name))

export function readLink(storage) {
  try {
    const { address, choice, mixer } = JSON.parse(storage.getItem(KEY))
    if (!address || !text(address) || !(choice === 'audio' || choice === 'auto' || device(choice)) || !(mixer == null || device(mixer))) return null
    return { address, choice, mixer: mixer ?? null }
  } catch { return null }
}
export function writeLink(storage, link) {
  try { storage.setItem(KEY, JSON.stringify(link)) } catch { /* only a convenience */ }
}
export const linkLabel = ({ choice, mixer }) => [choice === 'auto' ? 'Automatic' : choice === 'audio' ? 'Audio only' : 'Player ' + choice.number, mixer && 'mixer'].filter(Boolean).join(' + ')
