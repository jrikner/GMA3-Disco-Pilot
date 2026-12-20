import test from 'node:test'
import assert from 'node:assert/strict'
import { audioOnly, trusted, allowedUrl, validateAction } from '../electron/boundary.cjs'
import * as client from '../src/osc/client.js'
import {pingConsole} from '../src/ma3/importShow.js'
test('only app document, audio-only permission, bounded actions and known fixture origins',()=>{
 const file='file:///Users/a/index.html'
 assert.ok(trusted(file,file))
 assert.ok(!trusted(file+'2',file))
 assert.ok(!trusted('http://localhost:51730','http://localhost:5173'))
 assert.ok(audioOnly({mediaTypes:['audio']}))
 for (const mediaTypes of [['video'],[],['audio','video']]) assert.ok(!audioOnly({mediaTypes}))
 assert.ok(allowedUrl('https://open-fixture-library.org/api/v1/search?query=test'))
 assert.ok(!allowedUrl('https://open-fixture-library.org.example.com/api/v1/search'))
 assert.ok(!validateAction('osc:send',{address:'/anything',args:['X']}))
 assert.ok(!validateAction('osc:send',{address:'/cmd',args:['A','B']}))
 assert.ok(validateAction('osc:send',{address:'/cmd',args:['Lua "Printf(1)"']}))
})
test('resolved peer and actual route override guessed local address, reject late or conflicting responses',async()=>{
 let listener, sent, fake='10.1.1.1'
 globalThis.window={electronAPI:{
  oscConnect:async()=>({success:true,peer:'10.0.0.1',replyHost:'10.0.0.2',localAddresses:['10.1.1.2']}),
  oscStartReceive:async()=>({success:true}), onOscReceived:f=>{listener=f},
  oscSend:async({args:[cmd]})=>{sent=cmd;listener({from:fake,address:'/dp/ping',args:[cmd.match(/'(t[a-f0-9]{32})'/)[1],'2.5','false','A']});return {success:true}}
 }}
 await client.connect({host:'desk.local',port:8000})
 assert.equal((await pingConsole({timeoutMs:10})).success,false)
 assert.match(sent,/10\.0\.0\.2/)
 fake='10.0.0.1'
 assert.equal((await pingConsole({timeoutMs:10})).success,true)
 client.invalidateDestination()
 assert.equal(client.isReady(),false)
 delete globalThis.window
})
test('reject malformed profile replacement, route and DJ selection before side effects',async()=>{
 const {validateDjStart}=await import('../electron/boundary.cjs')
 const profile={name:'Trial',overwrite:true,data:{version:3,session:{fixtureGroups:[],name:'Venue'}}}
 assert.equal(validateAction('profile:save',profile),true)
 for(const patch of [{overwrite:'false'},{data:[]},{data:{}},{data:{version:4,session:{fixtureGroups:[]}}},{data:{version:3,session:{fixtureGroups:[null]}}}])
  assert.equal(validateAction('profile:save',{...profile,...patch}),false)
 assert.equal(validateAction('net:route',{host:'desk.local',port:8000}),true)
 for(const route of [{},{host:'bad address',port:8000},{host:'desk',port:0}])assert.equal(validateAction('net:route',route),false)
 const interfaces=[{address:'192.0.2.1',internal:false}]
 const id=crypto.randomUUID()
 assert.equal(validateDjStart('*',id,interfaces),true)
 assert.equal(validateDjStart('192.0.2.1',id,interfaces),true)
 for(const args of [['',id],['192.0.2.2',id],['192.0.2.1',null],['*',[]]])assert.equal(validateDjStart(...args,interfaces),false)
})
