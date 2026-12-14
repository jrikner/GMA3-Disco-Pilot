// Apple TN3179: shared executable UUIDs can confuse Local Network privacy.
// The packaged Electron launcher inherits a UUID shared by unrelated apps.
// Change only LC_UUID in our thin arm64 launcher, before signing.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

function uniqueUuid(binary) {
  if (binary.readUInt32LE(0) !== 0xfeedfacf || binary.readUInt32LE(4) !== 0x100000c)
    throw new Error('Expected a thin arm64 Mach-O executable')
  let offset = 32
  const end = offset + binary.readUInt32LE(20)
  for (let i = 0; i < binary.readUInt32LE(16); i++) {
    const command = binary.readUInt32LE(offset)
    const size = binary.readUInt32LE(offset + 4)
    if (size < 8 || offset + size > end || end > binary.length) break
    if (command === 0x1b && size === 24) {
      binary.write(randomUUID().replaceAll('-', ''), offset + 8, 16, 'hex')
      return binary
    }
    offset += size
  }
  throw new Error('Missing or invalid Mach-O UUID')
}

module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return
  const name = packager.appInfo.productFilename
  const file = path.join(appOutDir, name + '.app', 'Contents', 'MacOS', name)
  fs.writeFileSync(file, uniqueUuid(fs.readFileSync(file)))
}
module.exports.uniqueUuid = uniqueUuid
