import { contentLua, IMPORT_PORT } from './reader.js'
import { deskRequest,literal } from './deskRequest.js'
import * as client from '../osc/client.js'
import { logLine } from '../showLog.js'

export const LEASE_SECONDS=6.5
const ARM_TIMEOUT_MS=7000 // the proof reads every object of the build in slices
const RENEW_TRIES=3
const RENEW_TIMEOUT_MS=600

// A recurring desk timer exists only while a lease is in force. Each sequence
// must still be the handle captured during ARM. Timed events have a separate
// deadline, independent of the heartbeat and any future packets.
// Contents are proved once at ARM. After that each command checks only the handle, and the contents are
// read again one sequence at a time in slices of a few milliseconds.
// The show name must match to start anything. It is not needed to stop: after Save As
// the captured pool, sequence handles and names still identify what is playing.
// While the desk is in Preview the command line may act on the preview playback, so nothing is
// started and an Off waits. The captured sequence itself is taken to 0 through its object at once.
// `previous` is this app's own last lease. After a dropout the new one takes its running layers over
// without a gap (or a held look, see `keep`): anything timed goes off, and so does a sequence that is no longer the same object.
// `keep`: sequences that stay on when this app goes quiet. Everything else is released as usual, and
// DISARM and Take Over still release all of it.
export function leaseSource(id,numbers,show,proof='',{host,first,previous='',keep=[]}={}) {
  if(!/^\w+$/.test(id)||!/^\w*$/.test(previous)||!numbers.length||keep.some(n=>!numbers.includes(n))||numbers.some(n=>!Number.isSafeInteger(n)||n<=0)) throw Error('Invalid playback lease')
  if(host!=null && !/^\d+(?:\.\d+){3}$/.test(host)) throw Error('Check reply route.')
  return `
    local clock=require('socket').gettime
    local pool=DataPool()
    local function named() return Root().ManetSocket.Showfile==${literal(show)} end
    local function live() return DataPool()==pool and Programmer():Parent().Name=='Normal' end
    local function valid() return live() and named() end
    assert(valid(),'Show or programmer changed')
    local function free() return not DPLease or DPLease.closed and DPLease.ready() or DPLease.may and DPLease.may('${previous}') end
    assert(free(),'Another controller has playback or is still releasing')
    local targets,active,masters,digests,names={},{},{},{},{}
    for _,n in ipairs({${numbers.join(',')}}) do targets[n]=assert(pool.Sequences[n]) names[n]=targets[n].Name end
    local movement,dimmer=nil,nil
    ${proof}
    assert(valid(),'Show or programmer changed')
    assert(free(),'Another controller has playback or is still releasing')
    for n,obj in pairs(targets) do assert(pool.Sequences[n]==obj,'Sequence '..n..' was replaced') end
    local key='${id}'
    local deadline=clock()+${LEASE_SECONDS}
    local lease={}
    local function own(n) return valid() and targets[n] and pool.Sequences[n]==targets[n] end
    local pending={}
    local halt
    local function kept(n)
      if not named() and DataPool()~=pool then return false end
      local ok,same=pcall(function() return pool.Sequences[n]==targets[n] and targets[n].Name==names[n] end)
      return ok and same
    end
    local shaded={}
    local function shade(n)
      if shaded[n] or not kept(n) then return end
      shaded[n]=true
      pcall(function() targets[n]:SetFader({value=0,token=n==movement and 'FaderTemp' or 'FaderMaster'}) end)
    end
    local function off(n) return kept(n) and live() and Cmd('Off Sequence '..n)=='OK' end
    local function release(n,t,finish)
      if DPLease~=lease or not pending[n] then return end
      if not kept(n) then
        pending[n]=nil
        return
      end
      if not live() then
        shade(n)
        Timer(function() release(n,t,finish) end,0.2,1)
        return
      end
      local d=t>0 and math.min(1,math.max(0,t-clock())) or 1
      if not finish and d>0 then
        local f=n==movement and 'FaderTemp' or 'FaderMaster'
        Cmd(f..' Sequence '..n..' At 0 Fade '..d)
        Timer(function() release(n,t,true) end,d,1)
      elseif off(n) then
        pending[n]=nil
      else
        Timer(function() release(n,t,true) end,0.2,1)
      end
    end
    function lease.stop(k)
      if k~=key or lease.closed and not lease.held then return end
      lease.closed=true
      lease.held=nil
      for n,t in pairs(active) do pending[n]=true release(n,t,false) end
    end
    local keep={${keep.map(n=>`[${n}]=true`).join(',')}}
    function lease.lost()
      lease.closed=true
      for n,t in pairs(active) do
        if keep[n] and t==0 then lease.held=true else pending[n]=true release(n,t,false) end
      end
    end
    function lease.may(k) return k==key and not lease.closed or lease.held and not next(pending) end
    function lease.hand(same)
      lease.closed=true
      lease.held=nil
      local out={}
      for n,t in pairs(active) do
        if t==0 and kept(n) and same[n]==targets[n] then out[n]=0 else halt(n) end
      end
      active={}
      return out
    end
    function lease.ready()
      if next(pending) then return false end
      if not next(active) then return true end
      if not live() then return false end
      for n in pairs(active) do
        if kept(n) and targets[n]:HasActivePlayback()~=false then return false end
      end
      return true
    end
    function lease.check(k)
      assert(k==key and lease.closed,'Wrong output session')
      assert(lease.ready(),'Playback release unresolved. Check the original console.')
      for n in pairs(active) do assert(kept(n),'Replaced Sequence '..n) end
    end
    function halt(n)
      if off(n) then active[n]=nil return end
      if active[n] then active[n]=clock() end
      shade(n)
    end
    local queue,queued,checking,checkAt,sliced={},0,nil,clock()+1,0
    for n in pairs(digests) do queue[#queue+1]=n end
    local function inspect()
      if #queue==0 or clock()<checkAt or not valid() then return end
      if not checking then
        queued=queued%#queue+1
        local n=queue[queued]
        checking={n=n,co=coroutine.create(function() return content(targets[n],function() if clock()-sliced>0.004 then coroutine.yield() end end) end)}
      end
      sliced=clock()
      local n=checking.n
      if not own(n) then lease.stop(key) return end
      local ok,digest=coroutine.resume(checking.co)
      if ok and coroutine.status(checking.co)~='dead' then return end
      checking=nil
      checkAt=clock()+1
      if not ok or digest~=digests[n] then lease.stop(key) end
    end
    local reported=true
    local function report()
      local now=Programmer():Parent().Name=='Normal'
      if now==reported then return end
      reported=now
      ${host ? `pcall(function()
        local u=require('socket').udp() local function p(s) return s..string.rep(string.char(0),4-#s%4) end
        u:sendto(p('/dp/lease')..p(',ss')..p(key)..p(now and 'normal' or 'preview'),'${host}',${IMPORT_PORT}) u:close()
      end)` : ''}
    end
    local function tick()
      if lease.closed then return end
      report()
      if clock()>=deadline then lease.lost() return end
      for n,t in pairs(active) do
        if t>0 and clock()>=t then
          halt(n)
        end
      end
      inspect()
      if lease.closed then return end
      Timer(tick,0.025,1)
    end
    local seen={}
    function lease.renew(k)
      assert(k==key and not lease.closed and clock()<deadline and named(),'Playback expired')
      deadline=clock()+${LEASE_SECONDS}
      local out={'seen'}
      for i,s in pairs(seen) do out[#out+1]=i..':'..s end
      return table.concat(out,' ')
    end
    function lease.black(k)
      assert(k==key and not lease.closed and clock()<deadline,'Playback expired')
      for _,n in ipairs({${(first==null ? numbers : [first,...numbers.filter(n=>n!==first)]).join(',')}}) do if kept(n) then halt(n) end end
      if live() then
        if dimmer and kept(dimmer) then Cmd('FaderMaster Sequence '..dimmer..' At 0') end
        if movement and kept(movement) then Cmd('FaderTemp Sequence '..movement..' At 0') end
      end
    end
    local function late(i,s) return s and (seen[i] or 0)>s end
    function lease.run(k,n,c,d,s)
      if k~=key or lease.closed or clock()>=deadline then return end
      local kind=c:match('^Goto') and 'g' or c:match('^O') and 's' or c:match('^FaderM') and 'l' or c:match('^FaderT') and 't' or 'm'
      local at=math.abs(n)
      if late(kind..at,s) or (kind=='g' or kind=='s') and (late('g'..at,s) or late('s'..at,s)) then return end
      if n>0 and not valid() and c:match('^Off ') then halt(n) return end
      if not valid() then return end
      if n<0 then
        local m=masters[-n]
        if m and m.obj==ShowData().Masters.Speed[-n] and m.name==m.obj.Name then if Cmd(c)=='OK' then seen[kind..at]=s end else lease.stop(key) end
        return
      end
      if not own(n) then lease.stop(key) return end
      if c:match('^Off ') then
        if Cmd(c)=='OK' then active[n]=nil seen[kind..at]=s end
      else
        active[n]=d>0 and clock()+d or 0
        shaded[n]=nil
        if d>0 then
          local t=active[n]
          Timer(function()
            if not lease.closed and active[n]==t then halt(n) end
          end,d,1)
        end
        local first=c:match('^On ') or c:match('^Goto ')
        local done=Cmd(c)=='OK'
        if done then seen[kind..at]=s end
        if done and first and n~=movement and n~=dimmer and digests[n] then
          Cmd('FaderMaster Sequence '..n..' At 100')
        end
      end
    end
    if DPLease and DPLease.may and DPLease.may('${previous}') then active=DPLease.hand(targets) end
    tick() DPLease=lease
  `
}

let currentLease
let unreleased=null // our last lease when its release was never confirmed: the desk may still run it, and only we may take it over
let renewedAt=0 // when the last confirmed renewal was sent: the desk deadline is never earlier than this + LEASE_SECONDS
const clock=()=>performance.now()
export function playbackProof(inventory,plan) {
  const {sequences,speedMasters}=inventory.targets
  const masters=[...speedMasters,...(inventory.masterBindings||[])]
  const slot = n => {if(!Number.isSafeInteger(n)||n<1) throw Error('Invalid playback slot'); return n}
  if(!/^[a-zA-Z0-9-]+$/.test(inventory.id||'')) throw Error('Missing build receipt.')
  const dependencies=[]
  for(const [kind,rows] of [['MAtricks',inventory.targets.matricks],['Preset',inventory.targets.presets]]){
    for(const obj of rows||[]){
      if(!obj.content || !(kind==='Preset'?/^[1-9]\d*\.[1-9]\d*$/:/^[1-9]\d*$/).test(obj.no)) throw Error('Missing dependency proof.')
      dependencies.push(`check('${kind}','${obj.no}',assert(GetObject('${kind} ${obj.no}')),${literal(obj.content)})`)
    }
  }
  return [contentLua,
    `local function check(kind,no,obj,digest)
      local k='DP3P'..pool.No..'X'..kind..tostring(no):gsub('%.','P')
      local r=GetVar(GlobalVars(),k) or ''
      local head,tail=${literal(inventory.id)}..'|','|'..digest
      local known=DPReceipts and DPReceipts.pool==HandleToStr(pool) and DPReceipts.known[k]
      assert(not known or known==HandleToStr(obj),kind..' '..no..' was replaced')
      assert(r:sub(1,#head)==head and r:sub(-#tail)==tail,kind..' '..no..' ownership changed')
      assert(content(obj,rest)==digest,kind..' '..no..' content changed')
    end`,
    ...dependencies,
    plan.sequences.movement && 'movement='+slot(plan.sequences.movement),
    plan.sequences.dimmer && 'dimmer='+slot(plan.sequences.dimmer),
    ...sequences.map(({no,content})=>{
      if(!content) throw Error('Sequence '+no+' has no verified content. Rebuild.')
      return `digests[${slot(no)}]=${literal(content)} check('Sequence',${no},assert(targets[${no}]),digests[${no}])`
    }),
    ...masters.map(({no,name})=>`do local m=assert(ShowData().Masters.Speed[${slot(no)}]) assert(m.Name==${literal(name)},'Speed ${no} changed') masters[${no}]={obj=m,name=m.Name} end`),
    "for n in pairs(targets) do assert(digests[n],'Missing sequence proof') end"
  ].filter(Boolean).join(' ')
}
// What was last sent for each thing the desk holds, with a rising number. The renewal answers with the numbers it
// ran, so a packet lost on the way is found within one heartbeat. It never reads or fights what someone changes on
// the desk itself.
const sent=new Map()
const resent=new Map()
let serial=0
const SETTLE_MS=300
function record(command,no,master,until,action) {
  const kind=master?'m':{G:'g',O:'s'}[command[0]]||(command.startsWith('FaderM')?'l':'t')
  sent.set(kind+(no||master),{serial:++serial,command,action,timed:Boolean(until),at:clock()})
  return serial
}
// What the desk itself has confirmed, for the header: a send that left this Mac proves nothing.
let health=null, loggedAt=-Infinity
const parseSeen=reply=>/^seen\b/.test(reply||'') ? new Map(reply.split(' ').slice(1).map(p=>p.split(':')).map(([k,s])=>[k,+s])) : null
export function lostCommands(reply,renewSentAt) {
  const seen=parseSeen(reply)
  if(!seen) return []
  const cue=[...sent].filter(([key,e])=>key[0]==='g' && (seen.get(key)||0)>=e.serial).sort((a,b)=>b[1].serial-a[1].serial)[0]
  if(cue && health) health={...health,cue:cue[1].command.replace(/^Goto | Fade .*$/g,'')}
  const groups=new Map()
  for(const [key,entry] of sent) {
    const id=key[0]==='m'?key:key.slice(1)
    groups.set(id,[...(groups.get(id)||[]),{key,...entry}])
  }
  const lost=[]
  for(let list of groups.values()) {
    list.sort((a,b)=>a.serial-b.serial)
    const last=list.at(-1)
    // An Off or a level of 0 is the whole story. Otherwise only what came with or after the last Goto counts.
    if(/^Off | At 0\b/.test(last.command)) list=[last]
    const goto=list.findIndex(e=>e.key[0]==='g')
    if(goto>0) list=list.slice(goto)
    if(last.at>renewSentAt-SETTLE_MS) continue
    const from=list.findIndex(e=>!e.timed && (seen.get(e.key)||0)<e.serial)
    if(from<0) continue
    const tries=resent.get(last.key)
    if(tries?.command===last.command && tries.count>=2) continue // the desk refuses it: do not hammer
    resent.set(last.key,{command:last.command,count:tries?.command===last.command?tries.count+1:1})
    lost.push(...list.slice(from).filter(e=>!e.timed))
  }
  return lost.map(({command,action})=>({command,action}))
}

export async function prepareLease(numbers,show,current,proof,first,keep) {
  const id=crypto.randomUUID().replaceAll('-','')
  await deskRequest(host=>leaseSource(id,numbers,show,proof,{host,first,previous:currentLease||unreleased||'',keep}),{current,sliced:true,timeoutMs:ARM_TIMEOUT_MS})
  // The desk clock started when the script ran, before its reply. The first renewal follows within one heartbeat.
  renewedAt=clock()
  currentLease=id
  unreleased=null
  sent.clear()
  resent.clear()
  health={ms:null,ok:true,missed:0,cue:''}
}

// Lost packets are retried. This throws only when the desk refuses, or when no renewal has been
// confirmed for the whole lease, so the desk has released by itself. False means unconfirmed so far.
async function confirmed(call,done=()=>{}) {
  const id=currentLease
  for(let i=0;i<RENEW_TRIES;i++){
    const at=clock()
    try {
      const reply=await deskRequest(`return DPLease.${call}('${id}')`,{timeoutMs:RENEW_TIMEOUT_MS,current:()=>id===currentLease,action:call==='renew'?'ping':'build'})
      const ms=Math.round(clock()-at)
      // Once a minute, and every slow one.
      if(ms>300 || at-loggedAt>=60000){ loggedAt=at; logLine(`Desk replied in ${ms} ms`) }
      health={...health,ms,ok:true}
      done(at,reply)
      return true
    } catch(error) {
      if(!error.noReply) throw error
      logLine('Desk did not answer a check')
      health={...health,ok:false,missed:(health?.missed||0)+1}
      if(clock()-renewedAt>=LEASE_SECONDS*1000) throw error
    }
  }
  return false
}

export const expiry={
  /** { ms, ok, missed, cue }: last confirmed round trip, whether the latest check was answered, misses since ARM. */
  health:()=>health,
  /** The desk script reports entering and leaving Preview at once; the ping finds out within 3 s if that is lost. */
  onPreview(notify){
    return window.electronAPI?.onOscReceived?.(({address,args,from})=>{
      const peer=client.getStatus().peer
      if(address!=='/dp/lease' || !currentLease || args?.[0]!==currentLease || peer && from?.replace(/^::ffff:/,'')!==peer) return
      notify(args[1]==='preview')
    })
  },
  /** `onLost` gets the commands that never reached the desk. */
  renew:onLost=>confirmed('renew',(at,reply)=>{
    renewedAt=at
    const lost=lostCommands(reply,at)
    if(lost.length) onLost?.(lost)
  }),
  // Every layer off in one desk step, the full-intensity base first. Repeating it is harmless.
  black(){ sent.clear(); return confirmed('black') },
  async stop(){
    const id=currentLease
    currentLease=null
    if(!id) throw Error('Missing playback session')
    unreleased=id
    const socket=client.getStatus().connectionId
    const result=await client.sendCmd(`Lua "DPLease.stop('${id}')"`,{action:'release'})
    if(!result.success) throw Error(result.error)
    await new Promise(resolve=>setTimeout(resolve,1100))
    await deskRequest(`DPLease.check('${id}')`,{current:()=>socket===client.getStatus().connectionId})
    if(unreleased===id) unreleased=null
  },
  wrap(command,until,action){
    const no=command.match(/^\w+ Sequence (\d+)/)?.[1]
    const master=command.match(/^Master 3\.(\d+) At BPM /)?.[1]
    if(!no && !master) return command
    if(!currentLease) throw Error('Playback lease unavailable')
    // No limit (restraint off) is 0 on the desk: Lua reads the word Infinity as nil and never runs the command.
    const duration=until && until!==Infinity ? (until-Date.now())/1000 : 0
    if(until && until!==Infinity && !(duration>0)) throw Error('Timed effect expired in transit')
    return `Lua "DPLease.run('${currentLease}',${no||-master},${literal(command)},${duration},${record(command,no,master,until,action)})"`
  },
}
