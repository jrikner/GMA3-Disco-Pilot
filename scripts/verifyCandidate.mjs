import asar from '@electron/asar'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {manifest,manifestPath,inventory,read,sha,tree,verifyByteMap,verifyInventory,verifyModels} from './candidateProof.mjs'

const args=process.argv.slice(2)
if (args.length!==3) throw Error('Usage · node scripts/verifyCandidate.mjs frozenRoot appPath outputDir')
const [root,app,out]=args.map(s=>path.resolve(s))
const resources=path.join(app,'Contents/Resources')
const archive=path.join(resources,'app.asar')
const bridge=path.join(resources,'beat-link')
const get=name=>asar.extractFile(archive,name)
const proof=JSON.parse(get(manifestPath))
assert.deepEqual(proof,manifest(root),'Staged files no longer match frozen manifest')
verifyByteMap(proof.source,name=>read(root,name))
verifyByteMap(proof.archive,get)
const files=asar.listPackage(archive).map(s=>s.slice(1)).filter(s=>/^(dist|electron|src)\//.test(s)&&!asar.statFile(archive,s).files)
verifyInventory([...Object.keys(proof.archive),manifestPath],files)
for(const pkg of ['node-osc','osc-min','binpack'])assert(JSON.parse(get('node_modules/'+pkg+'/package.json')).version)
const models=verifyModels(root,name=>get('dist/models/'+name))
verifyByteMap(proof.bridge,name=>read(bridge,name))
verifyInventory(Object.keys(proof.bridge),tree(bridge,''))
const components=inventory(root,bridge)
const record=JSON.parse(read(bridge,'COMPONENTS.json'))
assert.deepEqual(components,record.components)
assert.equal(record.distribution,'blocked')
assert.match(read(bridge,'NOTICES.txt').toString(),/Distribution blocked/)
execFileSync('java',['-jar',path.join(bridge,'bridge.jar'),'--self-test'],{timeout:30000})
fs.mkdirSync(out,{recursive:true})
const mod=name=>import(pathToFileURL(path.join(root,name)))
const {default:save}=await mod('electron/exportPlugin.cjs')
const {generateLuaPlugin,generatePluginXml,BUILD_PLUGIN_FILE:name}=await mod('src/ma3/luaExport.js')
const {buildRecipePlan,parseScriptText,scriptToText}=await mod('src/ma3/showPlan.js')
const plan=buildRecipePlan({fixtureGroups:[{maGroupName:'Test',attributes:{dimmer:true}}],show:{buildPhasers:false}})
const lua=generateLuaPlugin(parseScriptText(scriptToText(plan.script)))
const xml=generatePluginXml()
assert(xml.includes(name+'.lua')&&lua.includes('Store Sequence'))
const directory=await save(out,{name,lua,xml})
for(const [ext,value] of Object.entries({lua,xml})) assert.equal(read(directory,name+'.'+ext).toString(),value)
const summary={archive:sha(fs.readFileSync(archive)),manifest:sha(get(manifestPath)),models,components,distribution:'blocked',pluginPair:directory,
  archiveFiles:files.length,helperFiles:Object.keys(proof.bridge).length,helperSelfTest:true}
fs.writeFileSync(path.join(out,'candidate-proof.json'),JSON.stringify(summary,null,2))
fs.copyFileSync(path.join(root,manifestPath),path.join(out,'build-proof.json'))
console.log('Verified',summary.archive,files.length,'archive files,',models,'shards, Java self test,',components.length,'dependencies and frozen exporter pair. Distribution blocked.')
