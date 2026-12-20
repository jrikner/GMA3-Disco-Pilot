import {spawnSync} from 'node:child_process'
import {_electron} from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const executablePath=fs.realpathSync(process.argv[2])
assert.ok(executablePath.includes('/release/pilot-1218/stage-'))
const profile=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pilot-lifecycle-')))
const directory=path.join(profile,'profiles')
fs.mkdirSync(directory)
const prior=process.argv[3]
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const copy=path.join(directory,'Prior.json')
if(prior)fs.copyFileSync(prior,copy,fs.constants.COPYFILE_EXCL)
else fs.writeFileSync(copy,JSON.stringify({session:{name:'Legacy',fixtureGroups:[{maGroupName:'One'}]}}))
const digest=hash(copy)
const launch=()=>_electron.launch({executablePath,env:{...process.env,NODE_ENV:'production',DISCO_ISOLATED:'1'},
  args:['--user-data-dir='+profile,'--mute-audio','--use-fake-device-for-media-stream','--disable-background-networking'],timeout:60000})
async function verify(app){
  const identity=await app.evaluate(({app})=>[app.isPackaged,process.execPath,app.getPath('userData'),app.commandLine.hasSwitch('mute-audio'),process.env.DISCO_ISOLATED])
  assert.deepEqual(identity,[true,executablePath,profile,true,'1'])
  console.log('Verified',identity)
  const page=await app.firstWindow()
  page.setDefaultTimeout(12000)
  await page.getByLabel('Open a saved setup').waitFor()
  assert.equal(await page.evaluate(async()=> (await window.electronAPI.profileList()).path),directory)
  return page
}
let app=await launch()
try{
 const page=await verify(app)
 for(const flags of [[],['-O']]){
   const refusal=spawnSync('python3',[...flags,'-c',`import sys
from pathlib import Path
from scripts.verified_install import check_idle
try:
    check_idle(Path(sys.argv[1]))
except RuntimeError as err:
    if 'Quit this installation' in str(err):
        print('Running bundle correctly refused')
        sys.exit(0)
    raise
sys.exit(1)`,path.resolve(executablePath,'../../..')],{encoding:'utf8'})
   console.log(refusal.stdout.trim(),flags)
   assert.equal(refusal.status,0,refusal.stderr)
 }
 const button=name=>page.getByRole('button',{name,exact:true})
 const state=()=>page.evaluate(()=>window.qualification())
 await page.getByLabel('Open a saved setup').selectOption({label:'Prior'})
 await button('Open in rehearsal').click()
 await button('Stop Listening').waitFor()
 assert.equal((await state()).mode,'rehearsal')
 assert.ok((await state()).isCapturing)
 console.log('Isolated migration, disarmed rehearsal, simulated audio started')
 // Veto a real native Quit while the test renderer is active.
 await app.evaluate(({app,BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0]
    globalThis.vetoes=0
    win.once('close',e=>{e.preventDefault();globalThis.vetoes++})
    app.quit()
 })
 await page.waitForTimeout(600)
 assert.equal(await app.evaluate(()=>globalThis.vetoes),1)
 assert.equal((await state()).isCapturing,true)
 // Intercept fetch inside the disposable worker only. Exercise the packaged
 // parser, byte accounting and termination without opening an external socket.
 await app.evaluate(async({app})=>{
   const requireModule=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/electron/main.cjs')
   const code=requireModule('node:fs').readFileSync(app.getAppPath()+'/electron/fixtureLookup.cjs','utf8')
   const prefix=app.getAppPath()+'/electron/'
   const loader=requireModule('node:module')
   const real=process.getBuiltinModule('node:worker_threads')
   const mock=`
     globalThis.fetch=async url=>{
       if(url.endsWith('large'))return new Response('a'.repeat(2100000))
       if(url.endsWith('slow'))return new Promise(resolve=>setTimeout(resolve,30000))
       if(url.endsWith('broken'))throw Error('interrupted response')
       return new Response('{"ok":true}')
     }
   `
   class OfflineWorker extends real.Worker{
     constructor(_,options){
       super(mock+code.replace("require('./boundary.cjs')","({allowedUrl:()=>true})"),{...options,eval:true})
     }
   }
   const wrapped=new loader.Module(prefix+'fixtureLookup.cjs')
   wrapped.filename=prefix+'fixtureLookup.cjs'
   wrapped.require=id=>id==='node:worker_threads'?{...real,Worker:OfflineWorker}:requireModule(id==='./boundary.cjs'?prefix+'boundary.cjs':id)
   wrapped._compile(code,wrapped.filename)
   const lookup=wrapped.exports
   const url='https://open-fixture-library.org/api/v1/'
   if(!(await lookup(url+'valid')).ok)throw Error('Failed valid fixture')
   for(const [suffix,expected] of [['large','too large'],['broken','interrupted']]){
     const err=await lookup(url+suffix).then(()=>'',e=>e.message)
     if(!err.includes(expected))throw Error('Unexpected '+err)
   }
   globalThis.catalogue=lookup(url+'slow',3000).then(()=>'',e=>e.message)
 })
 const time=Date.now()
 await button('Take Over').click()
 await page.keyboard.press('Space')
 assert.ok(await button('Resume Preview').isVisible())
 await button('Resume Preview').focus()
 await page.keyboard.press('Enter')
 await button('Take Over').waitFor()
 const elapsed=Date.now()-time
 assert.ok(elapsed<3000)
 assert.match(await app.evaluate(()=>globalThis.catalogue),/timed out/)
 console.log('Isolated valid, oversized, interrupted and slow catalogue responses, takeover and resume ms',elapsed)
 await button('Stop Listening').click()
 console.log('Quit veto retained active input and keyboard control')
 for(const type of ['json','csv']){
   const file=path.join(profile,'report.'+type)
   fs.writeFileSync(file,'old')
   const send=()=>page.evaluate(fileType=>window.electronAPI.fileSave({defaultName:'report.'+fileType,fileType,content:'retry'}),type)
   await app.evaluate(({dialog})=>{dialog.showSaveDialog=async()=>({canceled:true})})
   assert.equal((await send()).canceled,true)
   await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({filePath})},file)
   await app.evaluate(({app})=>{
     const writer=process.getBuiltinModule('node:fs')
     const original=writer.renameSync
     writer.renameSync=(a,b)=>{
       if(b.startsWith(app.getPath('userData')+'/report.')){ writer.renameSync=original;throw Error('Simulated full disk') }
       return original(a,b)
     }
   })
   assert.equal((await send()).success,false)
   assert.equal(fs.readFileSync(file,'utf8'),'old')
   assert.equal((await send()).success,true)
   assert.equal(fs.readFileSync(file,'utf8'),'retry')
   console.log(type,'cancel, full disk, retained original and retry passed')
 }
 const save=value=>page.evaluate(value=>window.electronAPI.profileSave({name:'Trial',data:{version:3,session:{fixtureGroups:[],name:value}},overwrite:true}),value)
 assert.ok((await save('First')).success)
 const trial=path.join(directory,'Trial.json'),original=hash(trial)
 assert.ok((await save('Second')).success)
 assert.equal(hash(trial+'.previous'),original)
 assert.equal(hash(copy),digest)
 const closeCount=await app.evaluate(async({BrowserWindow,ipcMain})=>{
    const win=BrowserWindow.getAllWindows()[0]
    const before=win.listeners('closed').length
    const denied=await ipcMain._invokeHandlers.get('profile:list')({sender:win.webContents,senderFrame:null})
    if(denied.success!==false) throw Error('Stale frame accepted')
    let closed=0
    win.on('closed',()=>closed++)
    win.close()
    await new Promise(resolve=>setTimeout(resolve,500))
    return {closed,before}
 })
 assert.equal(closeCount.closed,1)
 console.log('Stale frame rejected, exactly one close',closeCount)
 await app.close()
 app=await launch()
 const restarted=await verify(app)
 assert.equal(await restarted.evaluate(()=>!!window.qualification),false)
 assert.equal(hash(copy),digest)
 if(prior)assert.equal(hash(prior),digest)
 console.log('Relaunch safe, previous bytes preserved, real legacy profile copy',!!prior)
}finally{
 await app.close().catch(()=>{})
 fs.rmSync(profile,{recursive:true,force:true})
}
