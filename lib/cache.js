const fs = require('fs')
const path = require('path')

const slug = (s) => s.replace(/[:/]/g, '_')

const hostSlug = (host) => host ? slug(host.replace(/^https?:\/\//, '')) : ''

const responsePath = (dir, scenario, promptId, model, host) => {
  const h = hostSlug(host)
  return path.join(dir, 'responses', h ? `${scenario}_${promptId}_${slug(model)}_${h}.json` : `${scenario}_${promptId}_${slug(model)}.json`)
}

const scorePath = (dir, scenario, promptId, candidate, juror, host) => {
  const h = hostSlug(host)
  return path.join(dir, 'scores', h ? `${scenario}_${promptId}_${slug(candidate)}_by_${slug(juror)}_${h}.json` : `${scenario}_${promptId}_${slug(candidate)}_by_${slug(juror)}.json`)
}

function read(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')) } catch { return null }
}

function write(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2))
}

module.exports = { responsePath, scorePath, slug, read, write }
