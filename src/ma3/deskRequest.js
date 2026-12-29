import { ask } from './importShow.js'
import { IMPORT_PORT } from './reader.js'
import * as client from '../osc/client.js'

export const literal = s => "'" + String(s).replace(/['"\\\r\n]/g,c=>"'..string.char("+c.charCodeAt(0)+")..'") + "'"
export function luaChunks(source,id) {
  source=source.trim().replace(/\s*\n\s*/g,' ')
  if (/["\\]|\]==\]|--/.test(source)||!/^\w+$/.test(id)) throw Error('Unsafe desk script')
  const k='DP_'+id
  const lines=[`Lua "${k}={}"`]
  let n=0
  for(let i=0;i<source.length;i+=850) lines.push(`Lua "${k}[${++n}]=[==[${source.slice(i,i+850)}]==]"`)
  lines.push(`Lua "local t=${k} ${k}=nil assert(rawlen(t)==${n}) assert(load(table.concat(t)))()"`)
  if (lines.some(x=>new TextEncoder().encode(x).length>1200)) throw Error('Desk text too long.')
  return lines
}

function oneLine(source) {
  source=source.trim().replace(/\s*\n\s*/g,' ')
  if(/["\\]|--/.test(source)) throw Error('Unsafe desk script')
  const line=`Lua "${source}"`
  return new TextEncoder().encode(line).length<=1200?line:null
}

const answer=(host,token)=>`local u=require('socket').udp() local function p(s) return s..string.rep(string.char(0),4-#s%4) end
        u:sendto(p('/dp/result')..p(',sss')..p('${token}')..p(tostring(ok))..p(tostring(msg or 'OK'):sub(1,1050)),'${host}',${IMPORT_PORT}) u:close()`

// Correlate acknowledgments with this socket and request. A local send is never a receipt.
export async function deskRequest(source,{current=()=>true,timeoutMs=3200,action='build',sliced=false}={}) {
  const result=await ask({address:'/dp/result',timeoutMs,
    send(host,token){
      if(!/^\d+(?:\.\d+){3}$/.test(host)) throw Error('Check reply route.')
      const body=typeof source==='function'?source(host):source
      // Sliced: the source may call rest() in long loops. The desk continues it from a timer, then replies.
      const script=sliced ? `local clock=require('socket').gettime local from
        local function rest() if clock()-from>0.02 then coroutine.yield() end end
        local job=coroutine.create(function() ${body} end)
        local function step()
          from=clock()
          local ok,msg=coroutine.resume(job)
          if ok and coroutine.status(job)~='dead' then Timer(step,0.01,1) return end
          ${answer(host,token)}
        end
        step()`
        : `local ok,msg=pcall(function() ${body} end) ${answer(host,token)}`
      // One packet when it fits: a request split over several is lost if any one of them is.
      const line=oneLine(script)
      if(line) return current()?client.sendCmd(line,{action}):{success:false,error:'Setup changed. Check the original console.'}
      return client.runScript(luaChunks(script,token),{intervalMs:35,shouldStop:()=>!current()})
    },
    onMessage:([,ok,message])=>ok==='true'?{success:true,message}:{success:false,error:message},
    onTimeout:()=> 'Desk did not confirm the action. Inspect the console before retrying.'})
  if(!result.success || !current()) throw Object.assign(Error(result.error||'Setup changed. Check the original console.'),{noReply:Boolean(result.timedOut)})
  return result.message
}
