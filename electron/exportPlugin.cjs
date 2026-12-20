const fs = require('node:fs/promises')
const path = require('node:path')

module.exports = async function exportPlugin(downloads, { name, lua, xml }) {
  if (typeof name !== 'string' || !/^DiscoPilot(?:Dinner(?:[01]{4})?|Build)$/.test(name) ||
      typeof lua !== 'string' || typeof xml !== 'string' || !lua || !xml) {
    throw Error('Invalid plugin files.')
  }
  const folder = await fs.mkdtemp(path.join(downloads, name + '-'))
  try {
    await fs.writeFile(path.join(folder, name + '.lua'), lua, { flag: 'wx' })
    await fs.writeFile(path.join(folder, name + '.xml'), xml, { flag: 'wx' })
    return folder
  } catch (error) {
    await fs.rm(path.join(folder, name + '.lua'), { force: true }).catch(() => {})
    await fs.rmdir(folder).catch(() => {})
    throw error
  }
}
