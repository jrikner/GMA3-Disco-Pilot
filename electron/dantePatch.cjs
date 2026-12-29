// Read the advertised ARC receiver channel list only. No patch commands.
const dgram = require('node:dgram')
const {isIPv4} = require('node:net')
const READ_RX = 0x3000
const PORT = 4440
const decoder = new TextDecoder('utf-8', { fatal: true })

function parsePage(packet, first) {
  const word = i => packet.readUInt16BE(i)
  if (packet.length < 12 || packet.length > 4096 || word(2) !== packet.length ||
      word(4) !== first || word(6) !== READ_RX || ![1, 0x8112].includes(word(8))) throw Error('Invalid RX reply.')
  const names = 12 + 20 * packet[10]
  if (names > packet.length || packet[11] > packet[10]) throw Error('Incomplete RX list.')
  function label(at) {
    const start = word(at)
    if (!start) return ''
    const end = packet.indexOf(0,start)
    if (start < names || end < start || end-start>255) throw Error('Invalid RX label.')
    return decoder.decode(packet.subarray(start,end))
  }
  const rows = Array.from({length:packet[11]},(_,i)=>{
    const offset=12+20*i
    if(word(offset)!==first+i) throw Error('Unexpected RX order.')
    return {rx:first+i, label:label(offset+10), txDevice:label(offset+8), txLabel:label(offset+6)}
  })
  return {rows,more:word(8)===0x8112 && rows.length>0}
}

function readPatch(device,signal,createSocket=dgram.createSocket) {
  const {address,source}=device
  if (signal?.aborted || ![address,source].every(ip=>isIPv4(ip) && +ip.split('.')[0]>0 &&
      +ip.split('.')[0]!==127 && +ip.split('.')[0]<224) || address===source) return Promise.reject(Error('Invalid receiver address.'))
  return new Promise((resolve,reject)=>{
    const udp=createSocket('udp4')
    const rows=[]
    let settled=false, timer, again
    const cancel=()=>finish(Error('Patch read cancelled.'))
    function finish(err) {
      if(settled)return
      settled=true
      signal?.removeEventListener('abort',cancel)
      clearTimeout(timer)
      clearTimeout(again)
      try { udp.close() } catch {}
      if(err) reject(err)
      else resolve(rows)
    }
    function next(){
      if(settled)return
      if(rows.length>=512) return finish(Error('RX list too large.'))
      const start=rows.length+1
      const request=Buffer.alloc(16)
      ;[0x27ff,16,start,READ_RX,0,1,start,0].forEach((word,index)=>request.writeUInt16BE(word,index*2))
      const ask=()=>{ if(!settled)udp.send(request,PORT,source,e=>{if(e)finish(e)}) }
      ask()
      // One lost packet must not fail the start. A late double reply is for a page already read and is ignored.
      clearTimeout(again)
      again=setTimeout(ask,500)
    }
    signal?.addEventListener('abort',cancel,{once:true})
    udp.on('error',finish)
    udp.on('message',(packet,peer)=>{
      if(settled || peer.address!==source || peer.port!==PORT || packet.length<12 || packet.readUInt16BE(4)!==rows.length+1)return
      try {
        const {rows:page,more}=parsePage(packet,rows.length+1)
        rows.push(...page)
        if(more)next()
        else finish()
      } catch(e) {finish(e)}
    })
    timer=setTimeout(()=>finish(Error('Receiver did not answer.')),1500)
    udp.bind(0,address,next)
  })
}

function resolvePatch(device,rows,channels){
  return rows.map(rx=>{
    const candidates=channels.filter(t=>t.address===device.address && t.device===rx.txDevice &&
      (t.name===rx.txLabel || t.aliases?.includes(rx.txLabel)))
    const tx=candidates.length===1 ? candidates[0] : null
    const reason= !rx.txDevice && !rx.txLabel ? 'Unpatched' : !rx.txDevice || !rx.txLabel ? 'Incomplete patch' :
      candidates.length>1 ? 'Ambiguous source' : !tx ? 'Source not advertised' : tx.reason
    return {...rx,reason,tx:reason ? null : tx}
  })
}
async function readReceivers(endpoints, channels, signal) {
  return Promise.all(endpoints.slice(0,16).map(async device=>{
    try {
      const rows=await readPatch(device,signal)
      return {...device,rows:resolvePatch(device,rows,channels)}
    } catch (e) {return {...device,rows:[],error:e.message}}
  }))
}
module.exports={parsePage,readPatch,resolvePatch,readReceivers}
