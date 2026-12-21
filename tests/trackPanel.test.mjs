import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

test('Track Data says why it is off instead of offering a start that always fails', async t => {
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server'
      import TrackPanel from './src/dashboard/TrackPanel.jsx'; 
      export default () => renderToStaticMarkup(<TrackPanel available devices={[]}/>)` },
    bundle: true, write: false, platform: 'node', format: 'cjs', loader: { '.css': 'empty', '.module.css': 'empty' }, logLevel: 'silent',
  })
  t.after(() => { delete globalThis.window })
  const render = trackData => {
    globalThis.window = { electronAPI: { trackData }, addEventListener() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } }
    globalThis.localStorage = globalThis.window.localStorage
    const module = { exports: {} }
    new Function('require', 'module', 'exports', outputFiles[0].text)(process.getBuiltinModule('module').createRequire(import.meta.url), module, module.exports)
    return module.exports.default()
  }
  const off = render(false)
  assert.match(off, /Not available yet/)
  assert.match(off, /<select disabled="">/)
  assert.match(off, /<button disabled="">Start Track Data/)
  assert.doesNotMatch(off, /Phrase lighting/)
  const on = render(true)
  assert.doesNotMatch(on, /Not available yet/)
  assert.match(on, /Phrase lighting/)
})
