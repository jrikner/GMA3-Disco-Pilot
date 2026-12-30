import {buildRecipePlan,scriptToText} from '../../src/ma3/showPlan.js'
import {captureInventory,reserveSlots} from '../../src/ma3/buildInventory.js'
import {recipeConsole} from '../fixtures/recipeConsole.mjs'
import {recipeProblem} from '../../src/ma3/recipePolicy.js'
import {groupProblem,verificationTargets} from '../../src/ma3/programGuard.js'
import assert from 'node:assert/strict'

// Stand-in for a completed local Build. The wizard test builds from scratch.
export function recipeFixture(session,show,endpoint='127.0.0.1:8000') {
  const plan=buildRecipePlan(session)
  assert.equal(recipeProblem(plan),'')
  const targets=verificationTargets(plan)
  const names=list=>list.map(({no,label,binding})=>({no,name:binding?.name??label,content:'f1e0f1e0f1e0f1e0'}))
  const groups=plan.groups.map((name,i)=>({name,no:/^\d+$/.test(name)?Number(name):i+1,n:1,t:[[1,1]]}))
  const seq=targets.sequences.map(t=>({...recipeConsole(t,groups),content:'a123456789abcdef'}))
  const dump={
    v:1,show,user:'Test',profile:'Test',preview:false,seqRange:[901,1200],seqUsed:seq.map(s=>s.no),seq,
    speed:names(targets.speedMasters).map(m=>({...m,refs:0,fader:50})),
    mat:names(targets.matricks),matSize:1000,presetPools:[1,2,3,4,21],
    presets:names(targets.presets).map(p=>{const [pool,no]=p.no.split('.').map(Number);return {pool,no,name:p.name,d:1,users:[],content:p.content}}),
    groups,
    types:[{name:'Wash',attrs:['Dimmer','Pan','Tilt','ColorRGB_R','ColorRGB_G','ColorRGB_B']}],pos:[],color:[],
  }
  for (const ref of targets.presetRefs) {
    const [pool,no]=ref.split('.').map(Number)
    dump[pool===2?'pos':'color'].push({no,name:'Test source '+ref})
  }
  assert.equal(groupProblem(plan,session,dump),'')
  const inventory=captureInventory('test-build',endpoint,dump,targets)
  const storage={}
  reserveSlots({getItem:key=>storage[key],setItem:(key,value)=>{storage[key]=value}},inventory.id,endpoint,show,targets)
  session.buildInventory={...inventory,protectedScript:scriptToText(plan.script)}
  session.builtAt=1
  session.builtLibrary=session.show?.library || 'full'
  return {dump,storage,hit:plan.sequences.hit}
}

// Browser-only transport. No UDP socket is created, even for callbacks. Reassemble
// the actual fragmented Lua request before acknowledging its operation + token.
export function simulateDesk({session,fixture}) {
  if (!localStorage.getItem('disco-pilot')) localStorage.setItem('disco-pilot', JSON.stringify({
    version:3,state:{session,osc:{host:'127.0.0.1',port:8000,prefix:''}},
  }))
  for (const [k,v] of Object.entries(fixture.storage)) localStorage.setItem(k,v)
  const listeners = new Set()
  const reply = window.reply = (address,...args) => setTimeout(()=>{
    if(window.relayOsc) return window.relayOsc({address,args,from:'127.0.0.1'})
    for(const fn of listeners) fn({address,args,from:'127.0.0.1'})
  },5)
  const chunks=JSON.stringify(fixture.dump).match(/.{1,1200}/g)
  window.calls=[]
  window.events=[]
  window.heard=[] // playback commands with the time they arrived
  // Build and Send: fixture.dump is the finished show. Every object stays hidden until the app's own guarded
  // store for it arrives. A desk keeps its show when the app restarts, so what is stored outlives a reload.
  const stored=fixture.building && new Set(JSON.parse(sessionStorage.getItem('desk')||'[]'))
  window.built=[]
  const show=()=>!stored ? fixture.dump : {...fixture.dump,
    seq:fixture.dump.seq.filter(s=>stored.has('Sequence '+s.no)), seqUsed:fixture.dump.seqUsed.filter(no=>stored.has('Sequence '+no)),
    mat:fixture.dump.mat.filter(m=>stored.has('MAtricks '+m.no)), presets:fixture.dump.presets.filter(p=>stored.has('Preset '+p.pool+'.'+p.no)),
    speed:fixture.dump.speed.map(m=>stored.has('Master 3.'+m.no) ? m : {...m,name:'Speed'+m.no})}
  window.ran={}
  window.frames=[]
  window.bad=[]
  const pending={}
  let lease, closed=true, challenge=100, pendingChallenge
  window.simulatedDesk={
    oscConnect: async ({host,port}) => ({success:host==='127.0.0.1'&&port===8000,peer:host,replyHost:host,iface:'lo0',localAddresses:[host]}),
    oscStartReceive: async () => ({success:true}),
    onOscReceived(fn) { listeners.add(fn); return ()=>listeners.delete(fn) },
    onMicrophonePermission:()=>()=>{},
    profileList:async()=>({success:true,profiles:[]}),
    async oscSend({address,args}) {
      const cmd=args[0]
      window.calls.push({address,cmd})
      if(window.unplugged) return window.unplugged==='here' ? {success:false,error:'send EHOSTUNREACH'} : {success:true}
      function invalid(reason) {
        window.bad.push(reason)
        return {success:false,error:reason}
      }
      if(address!=='/cmd'||!cmd.startsWith('Lua "')) return invalid('Unexpected message '+cmd.slice(0,90))
      const ping=cmd.match(/p\('\/dp\/ping'\)\.\.p\(',ssss'\)\.\.p\('(\w+)'\)/)
      const read=cmd.match(/f\('[^']+',\d+,'(\w+)'/)
      if(ping) reply('/dp/ping',ping[1],'2.5.1.1',String(Boolean(window.deskPreview)),window.otherShow||fixture.dump.show)
      if(read) {
        const response=window.changedSequence && fixture.reviewCount
          ? JSON.stringify({...fixture.dump, seq:fixture.dump.seq.map(s=>s.no===window.changedSequence ? {...s,name:'Edited elsewhere'} : s)}).match(/.{1,1200}/g)
          : window.deskPreview || window.otherShow || stored
            ? JSON.stringify({...show(), preview:Boolean(window.deskPreview), show:window.otherShow||fixture.dump.show}).match(/.{1,1200}/g)
            : chunks
        const respond=()=>response.forEach((v,i)=>reply('/dp/import',read[1],i+1,response.length,v))
        if(window.readMode==='damaged') reply('/dp/import',read[1],1,1,'invalid')
        else if(window.readMode==='silent') {}
        else if(window.delayRead) window.lateReply=respond
        else respond()
        if(window.stallRead){ window.stallRead=false; await new Promise(resolve=>setTimeout(resolve,10300)) }
      }
      const step=stored && cmd.match(/^Lua ".*assert\(Cmd\((.+?)\)=='OK'/)
      if(step) {
        const inner=step[1].slice(1,-1).replace(/'\.\.string\.char\((\d+)\)\.\.'/g,(_,n)=>String.fromCharCode(+n))
        window.built.push(inner)
        if(inner==='Preview On' || inner==='Preview Off') window.deskPreview=inner==='Preview On'
        else if(!window.deskPreview) return invalid('Stored outside Preview: '+inner)
        const object=inner.match(/^(?:Store|Label) ((?:Sequence|MAtricks|Preset|Master) [\d.]+)/)
        if(object) { stored.add(object[1]); sessionStorage.setItem('desk',JSON.stringify([...stored])) }
        return {success:true}
      }
      const begin=cmd.match(/^Lua "DP_(t\w+)=\{\}"$/)
      if(begin) pending[begin[1]]=[]
      const piece=cmd.match(/^Lua "DP_(t\w+)\[(\d+)\]=\[==\[(.*)\]==\]"$/)
      if(piece) pending[piece[1]][+piece[2]-1]=piece[3]
      const done=cmd.match(/^Lua "local t=DP_(t\w+) .*rawlen\(t\)==(\d+)/)
      const single=cmd.match(/^Lua "(local ok,msg=pcall\(.*p\('(t\w+)'\).*)"$/)
      if(done || single) {
        const id=done?done[1]:single[2],parts=done?pending[id]:[single[1]]
        const source=parts.join('')
        delete pending[id]
        if(done && parts.filter(Boolean).length!==+done[2]||!source.includes("p('/dp/result')..p(',sss')..p('"+id+"')")) return invalid('Incomplete request')
        const key=source.match(/local key='(\w+)'/)
        const op=source.match(/DPLease\.(renew|check|black)\('(\w+)'\)/)
        if (fixture.reviewCount && source.includes("return 'Reviewed '..#rows") &&
            source.includes('if false then for _,kind') && !source.includes("return 'Cleared '")) {
          window.events.push('review')
          reply('/dp/result',id,'true','Reviewed '+fixture.reviewCount)
          return {success:true}
        }
        // The build's own bookkeeping on the desk: the removal journal, its macro and the receipts.
        if(stored && !key && !op) { reply('/dp/result',id,'true','OK'); return {success:true} }
        if(key && source.includes('DPLease=lease')) {
          if((!closed && !source.includes("DPLease.may('"+lease+"')")) || !fixture.dump.seq.every(s=>source.includes('digests['+s.no+']'))) return invalid('No recipe proof')
          // A desk whose lease was never confirmed in time expires by itself, so it stays closed here.
          if(window.stallArm){ window.stallArm=false; await new Promise(resolve=>setTimeout(resolve,12300)); reply('/dp/result',id,'true','OK'); return {success:true} }
          if(window.delayArm){ window.lateReply=()=>reply('/dp/result',id,'true','OK'); return {success:true} }
          if(window.releasing-->0) { reply('/dp/result',id,'false','Another controller has playback or is still releasing'); return {success:true} }
          lease=key[1];closed=false
          window.events.push('armed')
        } else if(op && op[2]===lease && closed===(op[1]==='check')) window.events.push(op[1])
        else return invalid('Unknown lease operation')
        reply('/dp/result',id,'true',op?.[1]==='renew'?['seen',...Object.entries(window.ran).map(e=>e.join(':'))].join(' '):'OK')
      }
      const play=cmd.match(/^Lua "DPLease\.run\('(\w+)',(-?\d+),'([^']+)',([\d.]+),(\d+)\)"$/)
      if(play) {
        if(closed || play[1]!==lease) return invalid('Stale lease')
        if(window.dropGoto && play[3].startsWith('Goto')) { window.dropGoto=0; window.dropped=play[3]; window.droppedAt=window.events.length-1; return {success:true} }
        window.events.push(play[3])
        window.heard.push({t:Date.now(),cmd:play[3]})
        window.ran[({G:'g',O:'s',M:'m'}[play[3][0]]||(play[3].startsWith('FaderM')?'l':'t'))+Math.abs(play[2])]=play[5]
        if(window.delayAccent && play[3]==='Off Sequence '+fixture.hit) {
          await new Promise(resolve=>setTimeout(resolve,300))
          window.accentDone=true
        }
      }
      if(!play && cmd.includes('DPLease.run(')) return invalid('A desk cannot run '+cmd)
      const stop=cmd.match(/^Lua "DPLease\.stop\('(\w+)'\)"$/)
      if(stop) {
        if(closed || stop[1]!==lease) return invalid('Stale stop')
        window.events.push('stop')
        closed=true
        if(window.failOff) return {success:false,error:'Test release failed'}
      }
      const panel=cmd.match(/^Lua "DPPanel_(\w+)\('([^']+)'\)"$/)
      if(panel) {
        if(closed || panel[1]!==session.layoutInventory?.token) return invalid('Unpaired panel')
        const [verb,id,boot,n,serial,result,payload]=panel[2].split(/ (?=\S)/,7)
        if(verb==='hello') {
          if(pendingChallenge!==id) ++challenge
          pendingChallenge=id
          reply('/dp/synced',id+' '+challenge+' 0 challenge')
        }
        else if(verb==='sync' && +boot===challenge) {
          pendingChallenge=null
          window.frames.push({id,boot,n,serial,result,payload:panel[2].split(' ').slice(6).join(' ')})
          const frame=id+' '+boot+' '+n
          if(window.frames.length===1) reply('/dp/synced','obsolete '+boot+' '+n+' ok')
          else reply('/dp/synced',frame+(window.badReply?' error Missing appearance':' ok'))
        } else return invalid('Stale challenge '+panel[2].slice(0,100)+' expected '+challenge)
      }
      return {success:true}
    },
  }
  if(!window.electronAPI) window.electronAPI=window.simulatedDesk
}

// With an explicit staged executable, replace the isolated OSC IPC handlers
// before seeding the throwaway profile. No OSC or other network sockets.
export async function testRenderer(executablePath,audio) {
  const { chromium, _electron } = await import('playwright')
  const args=[...audio ? ['--use-file-for-fake-audio-capture='+audio,'--autoplay-policy=no-user-gesture-required',
    '--disable-features=AudioServiceSandbox'] : [], // a packaged app's audio process may not read the test track otherwise
    '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio','--disable-webgl','--disable-background-networking']
  if (executablePath) {
    const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os')
    assert(path.isAbsolute(executablePath) && !fs.realpathSync(executablePath).startsWith('/Applications/'),'Pass an absolute staged executable path')
    const profile=fs.mkdtempSync(path.join(os.tmpdir(),'pilot-muted-'))
    const app=await _electron.launch({executablePath,args:[...args,'--user-data-dir='+profile],
      env:{...process.env,DISCO_ISOLATED:'1',NODE_ENV:'production'},timeout:90000})
    const close=()=>app.evaluate(({app})=>app.exit(0)).catch(()=>{})
    try {
      const page=await app.firstWindow({timeout:45000})
      const [packaged,dir,exe]=await app.evaluate(({app})=>[app.isPackaged,app.getPath('userData'),process.execPath])
      assert(fs.realpathSync(exe)===fs.realpathSync(executablePath) && packaged && fs.realpathSync(dir)===fs.realpathSync(profile))
      await app.evaluate(({ipcMain})=>{
        for(const name of ['connect','send','startReceive']) {
          ipcMain.removeHandler('osc:'+name)
          ipcMain.handle('osc:'+name,({sender},msg)=>sender.executeJavaScript(
            'window.simulatedDesk.osc'+name[0].toUpperCase()+name.slice(1)+'('+JSON.stringify(msg)+')'))
        }
      })
      await page.exposeFunction('relayOsc',data=>app.evaluate(({BrowserWindow},reply)=>{
        BrowserWindow.getAllWindows()[0].webContents.send('osc:received',reply)
      },data))
      return {page,start:()=>page.reload(),close}
    } catch (error) {await close(); throw error}
  }
  const {preview}=await import('vite')
  const server=await preview({build:{outDir:process.env.E2E_DIST||'dist'},
    preview:{host:'127.0.0.1',port:0},logLevel:'error'})
  let browser
  const close=async()=>{await browser?.close();await server.close()}
  try {
    browser=await chromium.launch({executablePath:process.env.E2E_CHROMIUM||undefined,args})
    const page=await browser.newPage({viewport:{width:1024,height:700}})
    const url=server.resolvedUrls.local[0]
    await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin ? route.continue() : route.abort())
    return {page,start:()=>page.goto(url),close}
  } catch(error) {await close(); throw error}
}
