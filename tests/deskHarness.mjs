import { spawnSync } from 'node:child_process'
import { leaseSource } from '../src/ma3/deskExpiry.js'

/** Runs the real desk script in plain Lua with a small stand-in for the console. `body` asserts in Lua. */
export function runLease(body, { numbers = [1, 3, 7], show = 'show', proof = '', options } = {}) {
  const run = spawnSync('lua', ['-'], { encoding: 'utf8', input: `
  local now=0 events={} local timers={}
  package.preload.socket=function() return {gettime=function() return now end} end
  function Timer(f,dt) table.insert(timers,{now+dt,f}) end
  mode='Normal' showfile='${show}'
  function Cmd(c) table.insert(events,{t=now,c=c,mode=mode}) return 'OK' end
  pool={Sequences={}} current=pool
  function sequence(n)
    return {No=n,Name='DP '..n,HasActivePlayback=function() return false end,
      SetFader=function(_,v) table.insert(events,{t=now,c='SetFader '..n..' '..v.token..' '..v.value,mode=mode}) end}
  end
  for n=1,9 do pool.Sequences[n]=sequence(n) end
  function DataPool() return current end
  function Root() return {ManetSocket={Showfile=showfile}} end
  function Programmer() return {Parent=function() return {Name=mode} end} end
  function advance(t)
    while #timers>0 do
      table.sort(timers,function(a,b) return a[1]<b[1] end)
      if timers[1][1]>t then break end
      local e=table.remove(timers,1) now=e[1] e[2]()
    end
    now=t
  end
  function at(c) for _,e in ipairs(events) do if e.c==c then return e.t end end end
  function count(p) local n=0 for _,e in ipairs(events) do if e.c:match(p) then n=n+1 end end return n end
  function near(a,b) return a and math.abs(a-b)<0.06 end
  function dump() local s='' for _,e in ipairs(events) do s=s..string.format('%.2f %s | ',e.t,e.c) end return s end
  function install() ${leaseSource('abc', numbers, show, proof, options)} end
  install()
  function play(n,t) DPLease.run('abc',n,'On Sequence '..n,t or 0) end
  ${body}
  ` })
  if (run.status !== 0) throw new Error(run.stderr || String(run.error))
}
