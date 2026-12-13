/**
 * A silent default input: the no-signal message offers the built-in
 * microphone (one click), never when the operator chose an input.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { silentDefaultAlternative } from '../src/audio/capture.js'

const input = (deviceId, label) => ({ kind: 'audioinput', deviceId, label })
const defaultBlackHole = input('default', 'Default - BlackHole 2ch (Virtual)')
const blackHole = input('bh', 'BlackHole 2ch (Virtual)')
const builtIn = input('mic', 'MacBook Pro Microphone (Built-in)')
const usb = input('usb', 'Scarlett 2i2 USB')

test('silent virtual default with a built-in microphone: offer the microphone', () => {
  assert.equal(silentDefaultAlternative([defaultBlackHole, blackHole, usb, builtIn], null), builtIn)
  // No built-in microphone: another physical input.
  assert.equal(silentDefaultAlternative([defaultBlackHole, blackHole, usb], null), usb)
})

test('silent default without an alternative: nothing to offer', () => {
  assert.equal(silentDefaultAlternative([defaultBlackHole, blackHole], null), null)
  assert.equal(silentDefaultAlternative([input('default', 'Default - Loopback Audio'), input('lb', 'Loopback Audio'), input('zoom', 'ZoomAudioDevice')], null), null)
  assert.equal(silentDefaultAlternative([], null), null)
  // The default already is the built-in microphone: nothing else to try.
  assert.equal(silentDefaultAlternative([input('default', 'Default - MacBook Pro Microphone (Built-in)'), builtIn, blackHole], null), null)
})

test('a chosen input is never overridden', () => {
  assert.equal(silentDefaultAlternative([defaultBlackHole, blackHole, builtIn], 'bh'), null)
})
