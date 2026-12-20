// Use the same silent microphone and mock OSC as the offline dashboard suite.
process.env.DJ_LOOPBACK = '1'
await import('./dashboard.e2e.mjs')
