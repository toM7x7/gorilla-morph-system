// 実行場所にかかわらず、この kit と隣の items/ の間だけを同期する。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const kit = fileURLToPath(new URL('../', import.meta.url))
const items = resolve(kit, '../items')
const reader = ['henshin/reader.ts', 'henshin/abilities.ts', 'canon.ts']
const profiles = {
  'avatar-pedestal': [...reader, 'keep.ts', 'look.ts', 'stage.ts', 'wear.ts'],
  reindeer: reader,
}
const manifest = 'henshin/SOURCE.json'
const source = 'gorilla-morph-system'
const hash = text => createHash('sha256').update(text).digest('hex')

// 初回のみ、確認済みのペデスタル v2 とトナカイ v6 からの移行を許す。
// 未記録のファイルを無条件に上書きするとアイテム独自の改変が消えてしまう。
const pedestalV2 = {
  'henshin/reader.ts': '2d1c05a22ce46796143e06bfee522d96e96f0947d0ae2997bcd7259a1fbd0f6d',
  'henshin/abilities.ts': 'c61b01d039b99e49e5e325f64570692c9c208509699475b1bc81e1166467755b',
  'canon.ts': '2cae9fe75564d4f538e97bb2673cfe4b5357b7344c20581908d825d0954ba7a2',
  'keep.ts': '9c31ddb7dbc904946a068ad39f98a0d5fc3790aaade5efe94803530f3cccb618',
  'look.ts': '7e1713d5ede9a5914f2a9bd6de240d885667c8d6d0f5e6542b9f1ff100d5d1e3',
  'stage.ts': '9a10fc4fbb353d5f80421e136031b240eb70d3ddc731c1914d6ac1fcd0833ca2',
  'wear.ts': '30c9734b42379fca090435edc61e03622dd1d622f288b66960380cc1ec45c738',
}
const initial = {
  'avatar-pedestal': pedestalV2,
  reindeer: {
    'henshin/reader.ts': '157c0f2c41e63106555c3ca08a626b51147488bf4eb5ee3f5c19a435892a9491',
    'henshin/abilities.ts': pedestalV2['henshin/abilities.ts'],
  },
}

function read(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile() || stat.nlink > 1) throw new Error(`通常の単独ファイルではありません ${path}`)
  return readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
}

function plan(item) {
  const dir = join(items, item, 'src')
  for (const folder of [items, join(items, item), dir, join(dir, 'henshin')]) {
    if (!lstatSync(folder).isDirectory()) throw new Error(`同期先を確認してください ${folder}`)
  }
  const record = read(join(dir, manifest))
  const previous = record === null ? null : JSON.parse(record)
  const paths = profiles[item]
  if (record !== null && (previous?.source !== source || previous.item !== item ||
      !previous.files || typeof previous.files !== 'object' || Array.isArray(previous.files) ||
      Object.entries(previous.files).some(([path, sha]) => !paths.includes(path) || !/^[a-f0-9]{64}$/.test(sha)))) {
    throw new Error(`${item} の ${manifest} を確認してください`)
  }
  const files = {}
  const updates = new Map()
  for (const path of paths) {
    const text = read(join(kit, 'src', path))
    if (!text) throw new Error(`正本がありません src/${path}`)
    files[path] = hash(text)
    const local = read(join(dir, path))
    if (local === text) continue
    const last = previous ? previous.files[path] : initial[item][path]
    if (local === null ? previous?.files[path] !== undefined : hash(local) !== last) {
      throw new Error(`個別変更または削除を検出しました ${item}/src/${path}。差分を確認してください`)
    }
    updates.set(path, text)
  }
  const changed = updates.size > 0 || paths.some(path => files[path] !== previous?.files[path])
  return { item, dir, files, updates, changed }
}

function write({ item, dir, files, updates }) {
  // 作業中の kit でも実際の内容はファイルごとのハッシュで照合できる。
  const git = (...args) => execFileSync('git', args, { cwd: kit, encoding: 'utf8' }).trim()
  const tracked = existsSync(join(kit, '.git'))
  const info = {
    source, item,
    kitHead: tracked ? git('rev-parse', 'HEAD') : null,
    kitModified: tracked ? Boolean(git('status', '--porcelain', '--', ...Object.keys(files).map(path => 'src/' + path))) : null,
    syncedAt: new Date().toISOString(),
    files,
  }
  for (const [path, text] of updates) writeFileSync(join(dir, path), text)
  writeFileSync(join(dir, manifest), JSON.stringify(info, null, 2) + '\n')
}

try {
  const [mode, ...targets] = process.argv.slice(2)
  if (!['--check', '--write'].includes(mode) || !targets.length || targets.some(name => !Object.hasOwn(profiles, name))) {
    throw new Error('node scripts/sync.mjs (--check|--write) (avatar-pedestal|reindeer) [もう一方の名前]')
  }
  // 全対象の差分を先に判定し、一つでも競合すれば書き込みを始めない。
  const plans = [...new Set(targets)].map(plan)
  for (const p of plans) {
    if (!p.changed) {
      console.log(p.item, '一致')
      continue
    }
    if (mode === '--write') write(p)
    else process.exitCode = 1
    console.log(p.item, mode === '--write' ? '更新済み' : '要同期', ...p.updates.keys(), manifest)
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
