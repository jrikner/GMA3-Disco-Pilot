const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads')
const {allowedUrl}=require('./boundary.cjs')
const limit=2*1024*1024
async function read(url, redirects=0) {
  if(!allowedUrl(url)||redirects>2) throw Error('Unsupported fixture address or redirect')
  const response=await fetch(url,{redirect:'manual'})
  if([301,302,303,307,308].includes(response.status)) return read(new URL(response.headers.get('location'),url).href, redirects+1)
  if(!response.ok) throw Error('Fixture lookup returned '+response.status)
  if(Number(response.headers.get('content-length'))>limit) throw Error('Fixture response too large')
  const chunks=[]
  let total=0
  for await (const part of response.body) {
    total+=part.length
    if(total>limit) throw Error('Fixture response too large')
    chunks.push(part)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}
let running=0
function lookup(url,timeoutMs=8000) {
  if(!allowedUrl(url)||running>=2) throw Error('Unsupported fixture address or busy. Retry.')
  const w=new Worker(__filename,{workerData:url,resourceLimits:{maxOldGenerationSizeMb:64}})
  running++
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Fixture lookup timed out')),Math.max(1,Math.min(10000,Number(timeoutMs)||8000)))
    w.once('message',resolve)
    w.once('error',reject)
    w.once('exit',()=>reject(Error('Fixture lookup interrupted')))
    w.once('exit',()=>clearTimeout(timer))
  }).finally(()=>{running--;w.terminate()})
}
if(!isMainThread) read(workerData).then(data=>parentPort.postMessage(data))
module.exports=lookup
