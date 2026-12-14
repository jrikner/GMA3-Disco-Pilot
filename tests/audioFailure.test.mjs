import test from 'node:test'
import assert from 'node:assert/strict'
import {captureFailure} from '../src/audio/capture.js'

test('persistent input errors wait for an operator, unplugged devices retry',()=>{
  for (const name of ['NotAllowedError','NotSupportedError','SecurityError']) {
    const result = captureFailure({name})
    assert.equal(result.retry,false)
    assert.match(result.message,/Start Listening/)
  }
  for(const name of ['NotFoundError','NotReadableError','AbortError']) {
    assert.equal(captureFailure({name}).retry,true)
  }
})
