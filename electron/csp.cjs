/**
 * The window's content security policy.
 *
 * The packaged app needs 'unsafe-eval' for one thing: Essentia's WebAssembly glue
 * (Emscripten embind in essentia-wasm.es.js) builds functions with new Function, and
 * 'wasm-unsafe-eval' does not cover that. The app's own bundle, TensorFlow.js
 * included, builds nothing from strings. Remote and inline scripts stay blocked.
 * See the README, "Why the app allows eval".
 */
function rendererCsp({ isDev }) {
  return [
    "default-src 'self'",
    isDev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' http://localhost:5173 ws://localhost:5173 http://127.0.0.1:5173 ws://127.0.0.1:5173",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
  ].join('; ')
}

module.exports = { rendererCsp }
