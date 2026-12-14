/**
 * The window's content security policy (electron/csp.cjs). The packaged app keeps
 * 'unsafe-eval' only because Essentia's WebAssembly glue builds functions from strings
 * (README, "Why the app allows eval"); remote and inline scripts stay blocked.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { rendererCsp } from '../electron/csp.cjs'

const directives = (policy) => Object.fromEntries(policy.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]))

test('the packaged window runs only its own scripts: no remote, inline or data scripts', () => {
  const csp = directives(rendererCsp({ isDev: false }))
  assert.deepEqual(csp['default-src'], ["'self'"])
  assert.deepEqual(csp['script-src'], ["'self'", "'unsafe-eval'"])
  for (const directive of ['script-src', 'worker-src', 'child-src']) {
    assert.ok(csp[directive].every((v) => !/^(https?:|\*|data:|'unsafe-inline')/.test(v)), `${directive}: ${csp[directive].join(' ')}`)
  }
})

test('only the dev server window allows inline scripts', () => {
  assert.match(rendererCsp({ isDev: true }), /script-src 'self' 'unsafe-inline' 'unsafe-eval'/)
})
