import assert from 'node:assert/strict'

// Call only on the already-isolated, disarmed candidate page before starting capture.
export async function checkPackagedGenre(page) {
  assert.match(page.url(),/^file:.*\.app\/Contents\/Resources\/app\.asar\/dist\/index\.html(?:[?#].*)?$/)
  const result=await page.evaluate(async()=>{
    const detector=await import(new URL('./genre-proof.js',location.href).href)
    return detector.inferCalibrationSignal()
  })
  assert.equal(result.labels,519)
  assert.equal(result.backend,'webgl')
  assert(result.top && Object.values(result.scores).some(n=>n>0))
  console.log('Packaged offline MAEST inference',JSON.stringify(result))
  return result
}
