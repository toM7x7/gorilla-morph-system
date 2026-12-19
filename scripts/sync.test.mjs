import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'

const pedestal = 'avatar-pedestal'
const both = [pedestal, 'reindeer']
const reader = 'henshin/reader.ts'
const record = 'henshin/SOURCE.json'

function fixture(t) {
  const temp = resolve(tmpdir())
  const root = mkdtempSync(join(temp, 'gorilla-sync-'))
  t.after(() => {
    assert.equal(dirname(root), temp)
    assert.match(basename(root), /^gorilla-sync-[a-zA-Z0-9]{6}$/)
    rmSync(root, { recursive: true })
  })
  const script = join(root, 'kit/scripts/sync.mjs')
  mkdirSync(dirname(script), { recursive: true })
  copyFileSync(new URL('./sync.mjs', import.meta.url), script)
  const src = name => name === 'kit' ? join(root, 'kit/src') : join(root, 'items', name, 'src')
  const put = (name, file, data) => writeFileSync(join(src(name), file), data)
  const get = (name, file) => readFileSync(join(src(name), file), 'utf8')
  const has = (name, file) => existsSync(join(src(name), file))
  for (const name of ['kit', ...both]) mkdirSync(join(src(name), 'henshin'), { recursive: true })
  for (const file of [reader, 'henshin/abilities.ts', 'canon.ts', 'keep.ts', 'look.ts', 'stage.ts', 'wear.ts']) {
    put('kit', file, file + '\r\n')
  }
  const run = (status, ...args) => {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })
    assert.ifError(result.error)
    assert.equal(result.status, status, result.stderr + result.stdout)
    return result.stderr
  }
  return { src, put, get, has, run }
}

test('対象の明示を求め、--check は一切書き込まない', t => {
  const { run, has } = fixture(t)
  run(2, '--write')
  run(2, '--write', pedestal, '../kit')
  run(2, '--write', 'constructor')
  run(1, '--check', ...both)
  assert.equal(has(pedestal, record), false)
  assert.equal(has(pedestal, reader), false)
  run(0, '--write', pedestal)
  assert.equal(has('reindeer', record), false)
})

test('体ごとのファイルを保ち、改行差や再実行で履歴を汚さない', t => {
  const { run, get, put, has } = fixture(t)
  put('reindeer', 'wear.ts', 'deer')
  put(pedestal, 'Item.tsx', 'item')
  run(0, '--write', ...both)
  assert.equal(get('reindeer', 'wear.ts'), 'deer')
  assert.equal(has('reindeer', 'stage.ts'), false)
  assert.equal(get('reindeer', 'canon.ts'), 'canon.ts\n')
  assert.equal(get(pedestal, 'wear.ts'), 'wear.ts\n')
  assert.equal(get(pedestal, 'Item.tsx'), 'item')
  const before = get(pedestal, record)
  assert.match(JSON.parse(before).files[reader], /^[0-9a-f]{64}$/)
  put(pedestal, reader, reader + '\r\n')
  run(0, '--check', ...both)
  run(0, '--write', ...both)
  assert.equal(get(pedestal, record), before)
  assert.equal(get(pedestal, reader), reader + '\r\n')
  put('kit', reader, 'v2')
  run(1, '--check', ...both)
  run(0, '--write', ...both)
  run(0, '--check', ...both)
  for (const name of both) assert.equal(get(name, reader), 'v2')
})

test('初回の未知のファイルと同期後の個別編集を守り、他の対象にも書き込まない', t => {
  const { run, put, has, get } = fixture(t)
  put('reindeer', reader, 'local')
  assert.match(run(2, '--write', ...both), /reindeer\/src\/henshin\/reader/)
  assert.equal(has(pedestal, record), false)
  put('reindeer', reader, get('kit', reader))
  run(0, '--write', ...both)
  put('reindeer', 'canon.ts', 'local')
  put('kit', reader, 'v2')
  run(2, '--check', ...both)
  run(2, '--write', ...both)
  assert.equal(get('reindeer', 'canon.ts'), 'local')
  assert.equal(get(pedestal, reader), reader + '\n')
})

test('削除したファイルと壊れた記録を勝手に復元しない', t => {
  const { run, put, get, src, has } = fixture(t)
  run(0, '--write', ...both)
  rmSync(join(src(pedestal), reader))
  run(2, '--write', pedestal)
  assert.equal(has(pedestal, reader), false)
  put('reindeer', record, get(pedestal, record))
  run(2, '--write', 'reindeer')
  put('reindeer', record, '{')
  run(2, '--write', 'reindeer')
  assert.equal(get('reindeer', record), '{')
})
