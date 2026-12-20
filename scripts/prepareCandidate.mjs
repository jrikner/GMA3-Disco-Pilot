import fs from 'node:fs'
import path from 'node:path'
import {bridgeRoot,inventory,manifest,manifestPath,read,verifyModels} from './candidateProof.mjs'

if (!process.argv[2]) throw Error('Supply an isolated frozen root after building Vite and Java')
const root=path.resolve(process.argv[2])
const bridge=bridgeRoot(root)
const components=inventory(root,bridge)
for (const dir of ['public','dist']) verifyModels(root,file=>read(root,dir+'/models/'+file))
const notices=[
  'Local evaluation only. Distribution blocked pending review of terms and source access.',
  'Beat Link 8.0.0 declares EPL 1.0 in the embedded POM. The earlier audit found EPL 2.0 in the tagged LICENSE.md.',
  'Compare https://github.com/Deep-Symmetry/beat-link/blob/v8.0.0/LICENSE.md with the packaged POM before redistribution.',
  'Crate Digger and Electro also declare EPL 1.0. Resolve each version independently.',
  'The listed Maven Central sources are version-specific candidate retrieval paths. Availability and correspondence remain unconfirmed.',
  'Inspect each lib JAR with unzip -p followed by its filename and the listed notice path.',
  ...components.map(c=>'\n'+c.file+'\nSHA-256 '+c.sha256+'\nPOM declaration · '+(c.pomLicenses.join(', ')||'No direct license declaration recorded')+
    '\nBundled terms · '+(c.terms.join(', ')||'No separate terms found, review required')+'\nSource candidate · '+c.sourceArchive),
]
fs.writeFileSync(path.join(bridge,'COMPONENTS.json'),JSON.stringify({distribution:'blocked',components},null,2))
fs.writeFileSync(path.join(bridge,'NOTICES.txt'),notices.join('\n')+'\n')
const proof=manifest(root)
fs.writeFileSync(path.join(root,manifestPath),JSON.stringify(proof,null,2))
console.log('Pinned source, archive and helper files',Object.values(proof).slice(1).map(o=>Object.keys(o).length))
