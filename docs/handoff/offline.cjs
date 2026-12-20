const fs=require('node:fs')
const events=require('node:events')
const dgram=require('node:dgram'),net=require('node:net')
const log=x=>fs.appendFileSync(process.env.PROOF_LOG,JSON.stringify([process.pid,x,process.argv[1]])+'\n')
const fail=what=>{log('FORBIDDEN '+what);throw new Error('Offline proof blocked '+what)}
log('start 9124 occupied')
let next=45000
const bound=new Map([[9124,'occupied']])
class Fake extends events.EventEmitter{
 address(){return {port:this.port||0,address:'127.0.0.1',family:'IPv4'}}
 bind(p,host,cb){
  this.port=p||next++
  log('bind '+this.port+' '+host)
  if(this.port===9124)fail('9124')
  if(bound.has(this.port)){queueMicrotask(()=>this.emit('error',Object.assign(Error('occupied'),{code:'EADDRINUSE'})));return this}
  bound.set(this.port,this)
  queueMicrotask(()=>{this.emit('listening');cb?.()})
  return this
 }
 connect(p,host,cb){
  log('connect '+p+' '+host)
  if(!host?.startsWith('127.'))fail('udp connect')
  queueMicrotask(cb)
 }
 send(buf,port,host){
  log('send '+port+' '+host)
  if(!host?.startsWith('127.')||!bound.has(port)||port===9124)fail('udp send')
  queueMicrotask(()=>bound.get(port).emit('message',buf,this.address()))
 }
 close(cb){
  if(bound.get(this.port)===this)bound.delete(this.port)
  if(cb)queueMicrotask(cb)
 }
}
dgram.createSocket=()=>new Fake()
dgram.Socket=Fake
const refuse=what=>()=>fail(what)
net.Socket.prototype.connect=refuse('TCP connect')
net.Server.prototype.listen=refuse('TCP bind')
globalThis.fetch=refuse('fetch')
globalThis.WebSocket=class{constructor(){fail('WebSocket')}}
for(const name of ['node:dns','node:dns/promises'])for(const m of Object.keys(require(name)).filter(k=>/^(lookup|resolve|reverse)/.test(k)))require(name)[m]=refuse(name+' '+m)
for(const name of ['node:http','node:https'])for(const m of ['get','request'])require(name)[m]=refuse(name+' '+m)
require('node:module').syncBuiltinESMExports()
