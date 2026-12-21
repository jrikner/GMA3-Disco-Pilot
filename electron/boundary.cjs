const { isIPv4 } = require('node:net')
function trusted(raw,expected) {
  try {
    const url=new URL(raw), app=new URL(expected)
    return url.protocol===app.protocol && url.host===app.host && !url.username && !url.password && url.pathname===app.pathname
  } catch {return false}
}
function audioOnly({mediaTypes,mediaType}={}) {
  const types=mediaTypes??[mediaType]
  return Array.isArray(types) && types.length===1 && types[0]==='audio'
}
function allowedUrl(value) {
  try {
    const u=new URL(value)
    return value.length<=2048 && !u.username && !u.password &&
      ((u.origin==='https://open-fixture-library.org' && u.pathname.startsWith('/api/v1/')) ||
      (u.origin==='https://gdtf-share.com' && /^\/apis?\/(public\/)?(getList.php|getFixtures.php|public\/fixtures|fixtures)$/.test(u.pathname)))
  }catch{return false}
}
function validateDjStart(address,generation,interfaces) {
  return typeof address==='string' && typeof generation==='string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(generation) &&
    interfaces.some(i=>address==='*' ? !i.internal : isIPv4(address) && i.address===address)
}
function validateAction(channel,options={}) {
  if(!options || typeof options!=='object' || Array.isArray(options)) return false
  switch(channel) {
    case 'osc:send': return /^(\/[\w.-]+)*\/cmd$/.test(options.address) && Array.isArray(options.args) &&
      options.args.length===1 && typeof options.args[0]==='string' && !/[\r\n\0]/.test(options.args[0]) && options.args[0].length<=6000
    case 'osc:startReceive':return options.port===9124
    case 'net:route':
    case 'osc:connect':return typeof options.host==='string' && options.host.length<=253 &&
      (isIPv4(options.host)||/^[\w][\w.-]*$/.test(options.host)) && Number.isInteger(options.port) && options.port>0 && options.port<=65535
    case 'net:fetchJson':return allowedUrl(options.url)
    case 'file:save':return typeof options.content==='string' && typeof options.defaultName==='string' &&
      ['json','csv','xml','txt','lua'].includes(options.fileType)
    case 'profile:save': {
      if (typeof options.name!=='string' || typeof options.overwrite!=='boolean' ||
          options.data?.version!==3 || !Array.isArray(options.data.session?.fixtureGroups)) return false
      try {
        require('../src/store/validateSetup.js').readProfile(options.data)
        return true
      } catch { return false }
    }
    case 'log:append':return Array.isArray(options.lines) && options.lines.length>0 && options.lines.length<=1000 &&
      options.lines.every(line=>typeof line==='string' && line.length<=500 && !/[\r\n\0]/.test(line))
    case 'profile:load':return typeof options.name==='string'
    case 'osc:disconnect':case 'log:reveal':case 'profile:list':case 'plugin:export':return true
    default:return false
  }
}
module.exports={audioOnly,trusted,allowedUrl,validateAction,validateDjStart}
