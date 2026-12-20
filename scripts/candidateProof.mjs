import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'

export const sha=data=>createHash('sha256').update(data).digest('hex')
export const read=(root,name)=>fs.readFileSync(path.join(root,name))
export const json=(root,name)=>JSON.parse(read(root,name))
export function verifyInventory(expected,actual) {
  assert.deepEqual([...actual].sort(),[...expected].sort(),'Unexpected or missing files')
}
export function verifyByteMap(lock,load) {
  for (const [file,expected] of Object.entries(lock)) {
    const data=load(file)
    assert(data?.length,'Missing or empty '+file)
    assert.equal(sha(data),expected,'SHA-256 mismatch '+file)
  }
}
export function verifyModelSet(lock,load) {
  const graph=JSON.parse(load('maest-30s-pw/model.json'))
  assert(graph.modelTopology && graph.weightsManifest?.length,'Missing graph')
  const files=graph.weightsManifest.flatMap(entry=>entry.paths.map(file=>'maest-30s-pw/'+file))
  assert(files.length>0)
  verifyInventory(files,Object.keys(lock).filter(file=>file.endsWith('.bin')))
  verifyByteMap(lock,load)
  return files.length
}
export function verifyModels(root,load) {
  const lock=json(root,'scripts/model-lock.json')
  const shards=verifyModelSet(lock,load)
  assert.equal(shards,83)
  const labels=load('discogs_519labels.txt').toString().trim().split(/\r?\n/)
  assert.equal(labels.length,519)
  assert.deepEqual(labels,JSON.parse(load('maest-30s-pw/metadata.json')).classes)
  return shards
}
export function tree(root,dir) {
  return fs.readdirSync(path.join(root,dir),{recursive:true}).sort()
    .map(name=>path.join(dir,name)).filter(name=>!name.endsWith('.DS_Store')&&fs.lstatSync(path.join(root,name)).isFile())
}
export const hashFiles=(root,files)=>Object.fromEntries(files.sort().map(file=>[file,sha(read(root,file))]))
export const bridgeRoot=root=>path.join(root,'release/track-intel/bridge')
export const manifestPath='dist/build-proof.json'
export function manifest(root) {
  const bridge=bridgeRoot(root)
  const packed=[...tree(root,'dist').filter(name=>!name.startsWith('dist/test-audio/')&&name!==manifestPath),...tree(root,'electron'),'src/djlink/liveDeck.js',
    'src/store/validateSetup.js','src/engine/calibration.js','src/fixtures/routes.js']
  const inputs=['package.json','package-lock.json','index.html','vite.config.js','tools/beat-link/pom.xml','tools/beat-link/build.sh',
    ...tree(root,'src'),...tree(root,'tools/beat-link/src'),...tree(root,'public/worklets'),
    'scripts/candidateProof.mjs','scripts/prepareCandidate.mjs','scripts/verifyCandidate.mjs','scripts/model-lock.json','scripts/bridge-lock.json']
  for(const name of ['dist/index.html','dist/genre-proof.js','dist/worklets/dante-input.js','dist/worklets/bpm-buffer-processor.js','dist/worklets/genre-buffer-processor.js']) {
    assert(packed.includes(name),'Missing '+name)
    if(name.startsWith('dist/worklets/'))assert(read(root,name).equals(read(root,name.replace('dist/','public/'))),name)
  }
  return {version:1,source:hashFiles(root,inputs),archive:hashFiles(root,packed),bridge:hashFiles(bridge,tree(bridge,''))}
}
export function inventory(root,bridge) {
  const lib=json(root,'scripts/bridge-lock.json')
  verifyInventory(Object.keys(lib),fs.readdirSync(path.join(bridge,'lib')))
  verifyByteMap(Object.fromEntries(Object.entries(lib).map(([file,m])=>[file,m.sha256])),name=>read(bridge,'lib/'+name))
  const records=[]
  for(const [file,m] of Object.entries(lib)) {
    const {groupId,artifactId,version}=m
    assert.equal(file,artifactId+'-'+version+'.jar')
    const jar=path.join(bridge,'lib',file)
    const entries=execFileSync('unzip',['-Z1',jar],{encoding:'utf8'}).split('\n')
    const terms=entries.filter(name=>/\/(license|notice)(\.|$)/i.test(name))
    const local=path.join(root,'tools/beat-link/.m2',groupId.replaceAll('.','/'),artifactId,version,artifactId+'-'+version+'-sources.jar')
    records.push({...m,file,terms,sourceArchive:'https://repo.maven.apache.org/maven2/'+groupId.replaceAll('.','/')+'/'+artifactId+'/'+version+'/'+artifactId+'-'+version+'-sources.jar',
      sourceFilePresentInBuildCache:fs.existsSync(local)})
  }
  return records
}
