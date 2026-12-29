import test from 'node:test'
import assert from 'node:assert/strict'
import { protectDraft, previousDrafts } from '../src/store/drafts.js'

const storage = (limit = Infinity) => {
  const data = new Map()
  return { getItem: k => data.get(k) ?? null, removeItem: k => data.delete(k),
    setItem(k, v) { if (v.length > limit) throw Error('QuotaExceededError'); data.set(k, v) } }
}
const setup = name => ({ name, fixtureGroups: [] })
const names = s => previousDrafts(s).map(d => d.name)

test('the last five drafts are kept, newest first, without copies', () => {
  const s = storage()
  assert.deepEqual(names(s), [])
  for (const n of ['1', '2', '3', '4', '5', '6']) protectDraft(s, setup(n))
  assert.deepEqual(names(s), ['6', '5', '4', '3', '2'])
  protectDraft(s, setup('4'), 'Friday')
  assert.deepEqual(names(s), ['Friday', '6', '5', '3', '2'])
})
test('a draft from the older version is still offered, and a damaged one hides nothing', () => {
  const s = storage()
  s.setItem('disco-pilot.previous-draft', JSON.stringify({ session: setup('old'), profileName: 'Old show' }))
  assert.deepEqual(names(s), ['Old show'])
  protectDraft(s, setup('new'))
  assert.deepEqual(names(s), ['new', 'Old show'])
  s.setItem('disco-pilot.previous-drafts', JSON.stringify([{ session: 4 }, null, { session: setup('fine') }]))
  assert.deepEqual(names(s), ['fine'])
})
test('full storage drops the oldest drafts, and refuses only when this one does not fit', () => {
  const s = storage(150)
  for (const n of ['a', 'b', 'c', 'd']) protectDraft(s, setup(n))
  assert.equal(names(s)[0], 'd')
  assert.ok(names(s).length < 4)
  assert.throws(() => protectDraft(s, setup('x'.repeat(200))), /Could not protect/)
  assert.equal(names(s)[0], 'd')
})
