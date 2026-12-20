import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {EventEmitter} from 'node:events'
import {subscribeTracks,useTracks} from '../src/dashboard/useTracks.js'

test('R11-08 preserve warnings only and phrase following across reconnect',()=>{
  for(const follow of [false,true]){
    const api={djTracks:async()=>({}),onDjTrack:()=>()=>{}}
    const stop=subscribeTracks(api,'a')
    useTracks.setState({follow})
    stop()
    const close=subscribeTracks(api,'b')
    assert.equal(useTracks.getState().follow,follow)
    close()
  }
})
for (const conflict of [true,false]) test(conflict?'R13-01 late claim ends a reserved player':'R13-04 silent helper stops once and restores passive discovery',()=>{
  const child=new EventEmitter()
  let stops=0,ended=0,error
  child.stdout=Object.assign(new EventEmitter(),{setEncoding(){}})
  child.stdin=Object.assign(new EventEmitter(),{end(){stops++}})
  const deps={'node:child_process':{spawn:()=>child},'node:fs':{existsSync:()=>true},'node:path':{}}
  const module={},timers=new Map()
  vm.runInNewContext(readFileSync('electron/trackBridge.cjs','utf8'),{
    module,require:k=>deps[k],process:{platform:'test'},
    setTimeout:(f,n)=>{timers.set(n,f);return n},clearTimeout:n=>timers.delete(n),
  })
  const addr='192.0.2.1'
  const stop=module.exports.launch('mock',addr,()=>{},why=>{ended++;error=why},4)
  const packet=p=>child.stdout.emit('data',JSON.stringify(p)+'\n')
  packet({type:'ready',number:4,address:addr})
  if(conflict)packet({type:'device',number:4,address:'192.0.2.2'})
  else timers.get(4000)()
  stop()
  child.emit('close')
  assert.equal(stops,1)
  assert.equal(ended,1)
  assert.match(error,conflict?/occupied/:/stalled/)
})

test('R13-02/07 duplicate numbers discard analysis and an unavailable retry leaves follow unchanged',async t=>{
  const {default:store}=await import('../src/store/appState.js')
  const original=store.getState().djState
  const device={role:'player',number:2,address:'192.0.2.3',name:'Deck'}
  let receive, requests=0
  const api={onDjTrack:cb=>{receive=cb;return ()=>{}},djTracks:async action=>{
    if(action==='retry'){requests++;throw Error('Disconnected')}
    return {}
  }}
  const stop=subscribeTracks(api,'a')
  t.after(()=>{stop();store.setState({djState:original})})
  useTracks.setState({follow:false})
  store.setState({djState:{devices:[device],conflicts:[]}})
  await useTracks.getState().toggle(true)
  receive({generation:'a',type:'ready',number:4})
  const packet={...device,generation:'a',generationId:7,type:'track',trackId:'USB:6',title:'Dance',analysisStatus:'No database'}
  receive(packet)
  const track=Object.values(useTracks.getState().tracks)[0]
  assert.equal(track.title,'Dance')
  await useTracks.getState().retry(track)
  assert.match(useTracks.getState().error,/retry failed/)
  store.setState({djState:{devices:[device,{...device,address:'192.0.2.4'}],conflicts:[2]}})
  receive(packet)
  store.setState({djState:{devices:[device],conflicts:[]}})
  assert.deepEqual(useTracks.getState().tracks,{})
  await useTracks.getState().retry(track)
  assert.equal(requests,1)
  assert.equal(useTracks.getState().follow,false)
})
test('R13-04 passive discovery socket is restored once after a helper stalls, beat socket never changes',async()=>{
  const sockets=new Map(),binds=[]
  const address='192.0.2.1'
  const child=new EventEmitter()
  child.stdout=Object.assign(new EventEmitter(),{setEncoding(){}})
  child.stdin=Object.assign(new EventEmitter(),{end(){}})
  const deps={
    'node:child_process':{spawn:()=>child},'node:fs':{existsSync:()=>true},'node:path':{},
    'node:os':{networkInterfaces:()=>({fake:[{address,family:'IPv4',netmask:'255.255.255.0'}]})},
    'node:dgram':{createSocket:()=>Object.assign(new EventEmitter(),{bind(port,cb){binds.push(port);sockets.set(port,this);this.close=()=>sockets.delete(port);cb()}})},
    './djLinkPackets.cjs':await import('../electron/djLinkPackets.cjs'),
    '../src/djlink/liveDeck.js':await import('../src/djlink/liveDeck.js')
  }
  const timers=new Map()
  function load(file){
    const module={}
    vm.runInNewContext(readFileSync('electron/'+file+'.cjs','utf8'),{
      module,require:k=>deps[k],process:{platform:'test'},setInterval:()=>1,clearInterval(){},
      setTimeout:(f,n)=>{timers.set(n,f);return n},clearTimeout:n=>timers.delete(n)
    })
    return module.exports
  }
  const reader=load('djLink').listen(address,()=>{})
  const beat=sockets.get(50001)
  reader.delegateDiscovery(true)
  const stop=load('trackBridge').launch('mock',address,()=>{},()=>reader.delegateDiscovery(false),4)
  child.stdout.emit('data',JSON.stringify({type:'ready',number:4,address})+'\n')
  timers.get(4000)()
  assert.equal(sockets.has(50000),false)
  child.emit('close')
  await stop()
  assert.equal(sockets.get(50001),beat)
  assert.deepEqual(binds,[50000,50001,50000])
  reader()
  assert.equal(sockets.size,0)
})
