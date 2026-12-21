import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { installCommands, previewLayout, parsePreview, tileStates, applyPress, TILES } from '../src/ma3/liveLayout.js'
import { controller, paired, panel, allowedLayoutCommand, poolNumber } from '../src/ma3/layoutProtocol.js'

const lua = process.env.LUA || 'lua'
const missing = spawnSync(lua, ['-v']).error?.code === 'ENOENT'
const desk = (...lines) => {
  const script = fileURLToPath(new URL('./fixtures/layoutDesk.lua', import.meta.url))
  const result = spawnSync(lua, [script], { input: lines.flat().join('\n') + '\n', encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr + result.stdout)
  return result.stdout.trim().split('\n').map(s => s.split('\t')).filter(r=>!r[1]?.includes(' step '))
}
const host = '127.0.0.1', show = 'practice'
const session = '1'.repeat(32), id = 'a'.repeat(32), other = '2'.repeat(32)
const token = 'b'.repeat(32), available = ['dimmer','movement','beam','strobe']
const config = {token,available}
const record = {...parsePreview('plan 1 2 2 930 950',config),status:'installed'}
const install = installCommands({host,id,config,record,show})
const boot = '1000000110000002'
const cmd = request => panel(token,request)
const request = (verb,proof='')=>cmd(`${verb} ${id} ${host} 9124 930 950 2 ${proof}`)
const hello = cmd('hello '+session+' '+host+' 9124')
const frame = (bpm,n=1,key=boot,owner=session)=>cmd(`sync ${owner} ${key} ${n} 0 a ${tileStates({bpm}).map((v,i)=>i+1+'.'+v).join('|')}`)
const luaTest = (title,fn)=>test(title,{skip:missing && 'Lua 5.4+ is required'},fn)

luaTest('R04-08/09 preview advances from 8 to 9, no writes on preview or plugin tap, exhausted range refused',()=>{
  const preview=layout=>previewLayout({host,id,config:{...config,layout},show})
  const rows=desk('!occupy',preview(8),'!counts',install,'!counts','!bare','!counts')
  assert.match(rows[0][1],/plan 1 2 9 930 950/)
  assert.equal(rows[1][1],'0')
  assert.match(rows[2][1],/installed/)
  assert.deepEqual(rows[3],rows[4])
  assert.match(desk('Lua "DataPool().Layouts.MaxCount=function() return 1 end"',preview(0))[0][1],/No free block/)
})
luaTest('R04-07/10 source, selection, show, packet loss and conflicting partial work refuse before additional writes',()=>{
  for(const before of ['!selection','!wrongshow',null]){
    const rows=desk(before||[],before ? install : install.filter((_,i)=>i!==2),'!counts')
    assert.match(rows[0][1],/error/)
    assert.equal(rows[1][1],'0')
  }
  const rows=desk(install,'!counts',install,'!counts','!modified',install,'!counts',hello)
  assert.deepEqual(rows[1],rows[3])
  assert.match(rows[4][1],/Plugin changed/)
  assert.deepEqual(rows[1],rows[5])
  assert.equal(rows[6][0],'error')
  assert.ok(!rows.flat().includes('changed plugin called'))
  const partial=desk('!fail',install,install)
  assert.match(partial[0][1],/Appearance 956/)
  assert.match(partial[1][1],/installed/)
  const conflict=desk('!fail',install,'!rename','!counts',install,'!counts')
  assert.match(conflict[2][1],/Conflict|changed/)
  assert.deepEqual(conflict[1],conflict[3])
})
luaTest('R04-02/03/12 lease pins route and instance, stale controls expire, restart needs handshake',()=>{
  const rows=desk(install,hello,frame(120),'!press 17','!press 18',cmd('hello '+other+' 127.0.0.2 9124'),
    frame(90,2,boot,other),frame(130,2),frame(122),'!tile 1','!press 17','!reload',frame(89,3),'!press 17',
    hello,frame(113,1,'1000000310000004'),'!press 17','!age','!press 17','!timeout','!tile 4')
  assert.match(rows[4][1],/Controller busy/)
  assert.equal(rows[6][2],'130 BPM')
  assert.deepEqual(rows.filter(r=>r[0]==='/dp/press').map(r=>[r[1].slice(33),r[2]]),[
    [boot+' 1 1 blackout',host],[boot+' 2 2 blackout',host],['1000000310000004 1 1 blackout',host]])
  assert.equal(rows.at(-1)[2],'STALE')
})
luaTest('R04-11 diagnostic press only and changed tile refusal',()=>{
  const rows=desk(install,request('test'),'!press 17','!timeout','!hide',request('test'))
  assert.match(rows[1][1],/display/)
  assert.equal(rows[2][0],'/dp/built')
  assert.match(rows[2][1],/key blackout/)
  assert.match(rows[3][1],/Tile moved/)
})
luaTest('R04-05/06 use a single removal ticket and keep shared links',()=>{
  const remove=request('remove',boot)
  const rows=desk(install,'!share',request('review'),remove,'!refs','!counts',remove,'!counts')
  assert.match(rows[1][1],/ticket/)
  assert.match(rows[2][1],/retained/)
  assert.deepEqual(rows[3].slice(1),['true','true'])
  assert.deepEqual(rows[4],rows[6])
  assert.match(desk(install,request('review'),'!wrongshow',remove).at(-1)[1],/changed/)
  const config2 = {available,token:'d'.repeat(32)}
  const reinstall=installCommands({host,id,show,config:config2,record:{...record,token:config2.token,slot:3}})
  const replaced=desk(install,request('review'),remove,reinstall,'!counts',remove,'!counts')
  assert.match(replaced[2][1],/removed/)
  assert.match(replaced[3][1],/installed/)
  assert.deepEqual(replaced[4],replaced[6])
})
test('R04-01/04 no legacy authority, stale or duplicate presses',()=>{
  assert.equal(paired(undefined,available),false)
  assert.equal(paired({...record,protocol:2},available),false)
  assert.equal(paired(record,['beam']),false)
  const c=controller({record,available,host,session})
  const s=tileStates({bpm:120})
  const press=`${session} ${boot} 1 1 blackout`
  assert.equal(c.next(s),hello)
  assert.equal(c.press('blackout',s),undefined)
  assert.equal(c.ack(session+' '+boot+' 0 challenge'),'pair')
  assert.equal(c.next(s),frame(120))
  assert.equal(c.ack(session+' '+boot+' 1 ok'),'ok')
  assert.equal(c.press(press,s),'blackout')
  assert.equal(c.press(press,s),undefined)
  c.next(s)
  assert.equal(c.press(press.replace('1 1 blackout','1 2 drop'),s),false)
  assert.equal(c.press(press.replace('1 1 blackout','1 3 blackout'),tileStates({bpm:121})),'blackout','a stale picture never refuses Blackout')
  assert.equal(c.press(press.replace('1 1 blackout','1 4 blackout'),s,true),false,'but it cannot end one')
  assert.equal(c.ack(session+' '+boot+' 2 ok'),'ok')
  assert.equal(c.press(press.replace('1 1 blackout','2 5 blackout'),tileStates({blackout:true}),true),false)
  for(const action of ['blackout:', 'layer:beam:more', 'lock:pop:rock']) assert.ok(!applyPress(action,{}))
  assert.equal(TILES.length,23)
  assert.ok(allowedLayoutCommand(frame(127)))
  for(const invalid of [hello.replace('9124','9000'),frame(127).replace('sync','build'),frame(127)+';Off Sequence 1',request('remove')]) assert.ok(!allowedLayoutCommand(invalid))
})
test('R04-14 invalid pool values stay in the local draft',()=>{
  for(const n of ['',-1,'1.5',NaN,10000]) assert.equal(poolNumber(n),null)
  for(const n of [0,1,9999]) assert.equal(poolNumber(n),n)
})
luaTest('R04-10 failed assignment resumes after volatile receipts are lost without writing a second macro',()=>{
  const rows=desk('!failAssignment',install,'Lua "DPJournal_'+token+'=nil"','!reload',install,'!counts')
  assert.match(rows[0][1],/Assign Appearance 956/)
  assert.match(rows[1][1],/installed/)
  assert.deepEqual(rows[2].slice(2),desk(install,'!counts').at(-1).slice(2))
})
luaTest('a refresh reads object contents only for what it repaints, and refuses a layout edited by hand',()=>{
  const rows=desk(install,hello,'!reads',frame(120),'!reads',frame(120,2),'!reads',frame(121,3),'!reads',
    'Lua "GetObject(\'Layout 2\').kids[3].Name=\'mine\'"',frame(121,4),'!reads',frame(122,5))
  const [,paired,same,changed,edited]=rows.filter(r=>r[0]==='reads').map(r=>+r[1])
  assert.ok(paired>40,'full check on pairing: '+paired)
  assert.equal(same,0)
  assert.ok(changed>0 && changed<paired/2,`${changed} of ${paired}`)
  assert.equal(edited,0)
  assert.match(rows.at(-1).join(' '),/error .*Layout content changed/)
})
luaTest('a second press waits for the first, except Blackout',()=>{
  const drop=TILES.findIndex(t=>t.action==='drop')+1,black=TILES.findIndex(t=>t.action==='blackout')+1
  const rows=desk(install,hello,frame(120),'!press '+drop,'!press '+drop,'!press '+black)
  assert.deepEqual(rows.filter(r=>/press/.test(r[0])).map(r=>r[1].split(' ').slice(-2).join(' ')),['1 drop','2 blackout'])
})
luaTest('R04-04 in-flight refresh rejects a stale press visibly and a correlated success is acknowledged',()=>{
  const rows=desk(install,hello,frame(120),'!press 17',frame(124,2),'!tile 4','!press 17',
    frame(124,3).replace(' 0 a ',' 2 y '),'!tile 4')
  assert.deepEqual(rows.filter(r=>r[0]==='tile').map(r=>r[2]),['REJECTED','ACCEPTED'])
})
test('R04-14 invalid autosave renders editable decimal and blocks all writes while valid 0 can be imported',async()=>{
  const {readFileSync}=await import('node:fs')
  const {transformSync}=await import('esbuild')
  const React=await import('react')
  const {renderToStaticMarkup}=await import('react-dom/server')
  const {readProfile,durableFields}=await import('../src/store/validateSetup.js')
  const deps={'react':React,'../ma3/liveLayout.js':await import('../src/ma3/liveLayout.js'),
    '../ma3/layoutProtocol.js':await import('../src/ma3/layoutProtocol.js')}
  const m={exports:{}}
  const code=transformSync(readFileSync('src/wizard/LayoutInstaller.jsx','utf8'),{loader:'jsx',format:'cjs'}).code
  new Function('require','module',code)(key=>deps[key]||{},m)
  const setup=n=>({session:{fixtureGroups:[],show:{liveLayoutNumber:n}}})
  const inventory={...record,show,endpoint:'mock'}
  const render=({show})=>renderToStaticMarkup(React.createElement(m.exports.default,{
    show,session:{layoutInventory:inventory,layoutHistory:[{}]},ready:true,plan:{sequences:Object.fromEntries(available.map(k=>[k,1]))},exportFeedback:()=>null
  }))
  assert.throws(()=>readProfile(setup(1.5)),/layout number/i)
  const invalid=render(durableFields(setup(1.5)).session)
  assert.match(invalid,/aria-invalid="true" value="1.5"/)
  assert.match(invalid,/whole numbers only/)
  assert.match(invalid,/disabled="">Preview Layout/)
  assert.match(invalid,/disabled="">Verify and reconnect/)
  assert.match(invalid,/legacy installation records/)
  assert.doesNotMatch(render(readProfile(setup(0))),/disabled="">Preview Layout/)
  for(const bad of [{macros:[]},{layout:1.5},{steps:null},{pool:-2}])assert.equal(paired({...record,...bad},available),false)
  assert.throws(()=>parsePreview('plan 1 1 1 9999 1',config))
})
test('D07 + R04-11 unavailable measured white has no macro and cannot pair to the full White panel',async()=>{
  const {liveConfig,layoutTiles,layoutIdentity}=await import('../src/ma3/liveLayout.js')
  const plan={sequences:Object.fromEntries(available.map(k=>[k,1]))}
  const disabled=liveConfig({}, {...plan,hasWhite:false}).available
  assert.ok(!layoutTiles(disabled).some(t=>t.action==='white'))
  assert.match(tileStates({available:disabled})[15],/Unused/)
  assert.equal(paired(record,disabled),false)
  const enabled=liveConfig({}, {...plan,hasWhite:true}).available
  assert.ok(layoutTiles(enabled).some(t=>t.action==='white'))
  assert.notEqual(layoutIdentity(disabled).plugin,layoutIdentity(enabled).plugin)
  assert.equal(paired(record,enabled),true)
})
