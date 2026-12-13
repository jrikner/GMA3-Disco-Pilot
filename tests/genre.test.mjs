/**
 * Genre path: the Discogs label table.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { APP_GENRES, DISCOGS_GENRE_TABLE, mapDiscogsLabelToGenre } from '../src/audio/genreTaxonomy.js'

test('every one of the 519 model labels maps to exactly one app genre', () => {
  assert.deepEqual(Object.keys(DISCOGS_GENRE_TABLE).sort(), [...APP_GENRES].sort())
  const labels = Object.values(DISCOGS_GENRE_TABLE).flat()
  assert.equal(labels.length, 519)
  assert.equal(new Set(labels).size, 519, 'no label listed twice')
  for (const label of labels) assert.ok(APP_GENRES.includes(mapDiscogsLabelToGenre(label)), label)
  // With the model files installed, the table covers the model's own label list exactly.
  const dir = process.env.DP_MODELS_DIR || new URL('../public/models', import.meta.url).pathname
  const file = `${dir}/discogs_519labels.txt`
  if (fs.existsSync(file)) {
    const model = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
    assert.deepEqual([...model].sort(), [...labels].sort())
  }
})

test('labels are not misfiled by words hidden inside other words', () => {
  assert.equal(mapDiscogsLabelToGenre('Pop---Chanson'), 'pop') // not latin ("son")
  assert.equal(mapDiscogsLabelToGenre('Rock---Hardcore'), 'rock') // not techno
  assert.equal(mapDiscogsLabelToGenre('Reggae---Dub'), 'pop') // not edm
  assert.equal(mapDiscogsLabelToGenre('Jazz---Soul-Jazz'), 'corporate') // not hiphop
})

