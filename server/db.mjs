import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const data = path.resolve(process.env.DATA_DIR || path.join(root, 'data'))
export const assets = path.join(data, 'assets')
mkdirSync(assets, { recursive: true })
export const db = new DatabaseSync(path.join(data, 'daimo.sqlite'))
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')

db.exec(
  'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS store (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent TEXT REFERENCES store(id));' +
  'CREATE TABLE IF NOT EXISTS sku (id TEXT PRIMARY KEY, store TEXT NOT NULL REFERENCES store(id), source_store TEXT NOT NULL REFERENCES store(id), source_sku TEXT, code TEXT NOT NULL, stock INTEGER NOT NULL CHECK(stock >= 0), draft TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE(store,code));' +
  'CREATE UNIQUE INDEX IF NOT EXISTS sku_source_once ON sku(store,source_sku) WHERE source_sku IS NOT NULL;' +
  'CREATE TABLE IF NOT EXISTS version (id TEXT PRIMARY KEY, sku_id TEXT NOT NULL REFERENCES sku(id), number INTEGER NOT NULL, hash TEXT NOT NULL, snapshot TEXT NOT NULL, created TEXT NOT NULL, UNIQUE(sku_id,number));' +
  'CREATE TABLE IF NOT EXISTS release (id TEXT PRIMARY KEY, version_id TEXT NOT NULL UNIQUE REFERENCES version(id), active INTEGER NOT NULL, created TEXT NOT NULL, withdrawn TEXT);' +
  'CREATE TABLE IF NOT EXISTS task (id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES version(id), channel TEXT NOT NULL, status TEXT NOT NULL, detail TEXT, attempts INTEGER NOT NULL, environment TEXT, remote_id TEXT, updated TEXT NOT NULL, UNIQUE(version_id,channel));' +
  'CREATE TABLE IF NOT EXISTS workspace (actor TEXT NOT NULL, store TEXT NOT NULL REFERENCES store(id), draft TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(actor,store));' +
  'CREATE TABLE IF NOT EXISTS asset (id TEXT PRIMARY KEY, store TEXT NOT NULL REFERENCES store(id), owner TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, created TEXT NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS version_asset (version_id TEXT NOT NULL REFERENCES version(id), asset_id TEXT NOT NULL REFERENCES asset(id), PRIMARY KEY(version_id,asset_id));' +
  'CREATE TABLE IF NOT EXISTS auth_session (id TEXT PRIMARY KEY, actor TEXT NOT NULL, expiry INTEGER NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS promoter (code TEXT PRIMARY KEY, store TEXT NOT NULL REFERENCES store(id), name TEXT NOT NULL, active INTEGER NOT NULL, hours INTEGER NOT NULL, actor TEXT, created TEXT NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS invite_history (sid TEXT NOT NULL, store TEXT NOT NULL REFERENCES store(id), code TEXT NOT NULL REFERENCES promoter(code), happened TEXT NOT NULL, expiry INTEGER NOT NULL, PRIMARY KEY(sid,store,code));' +
  'CREATE TABLE IF NOT EXISTS invite (sid TEXT NOT NULL, store TEXT NOT NULL REFERENCES store(id), code TEXT NOT NULL REFERENCES promoter(code), happened TEXT NOT NULL, expiry INTEGER NOT NULL, PRIMARY KEY(sid,store));' +
  'CREATE TABLE IF NOT EXISTS campaign (id TEXT PRIMARY KEY, store TEXT NOT NULL REFERENCES store(id), name TEXT NOT NULL, active INTEGER NOT NULL, trigger TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, per_owner INTEGER NOT NULL, total INTEGER NOT NULL, hours INTEGER, created TEXT NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS share (code TEXT PRIMARY KEY, owner TEXT NOT NULL, release_id TEXT NOT NULL REFERENCES release(id), campaign_id TEXT REFERENCES campaign(id), active INTEGER NOT NULL, image TEXT, created TEXT NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS share_event (code TEXT NOT NULL REFERENCES share(code), sid TEXT NOT NULL, event TEXT NOT NULL, happened TEXT NOT NULL, PRIMARY KEY(code,sid,event));' +
  'CREATE TABLE IF NOT EXISTS share_touch (sid TEXT NOT NULL, store TEXT NOT NULL REFERENCES store(id), code TEXT NOT NULL REFERENCES share(code), expiry INTEGER NOT NULL, PRIMARY KEY(sid,store));' +
  'CREATE TABLE IF NOT EXISTS reward (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaign(id), share_code TEXT NOT NULL REFERENCES share(code), owner TEXT NOT NULL, event_key TEXT NOT NULL, trigger TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, state TEXT NOT NULL, happened TEXT NOT NULL, UNIQUE(campaign_id,owner,event_key));' +
  'CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, sid TEXT NOT NULL, store TEXT NOT NULL REFERENCES store(id), request_id TEXT NOT NULL, request_hash TEXT, total INTEGER NOT NULL, status TEXT NOT NULL, shipping TEXT NOT NULL, expiry INTEGER NOT NULL, created TEXT NOT NULL, payment_status TEXT NOT NULL, payment_ref TEXT, referral_code TEXT REFERENCES promoter(code), share_code TEXT REFERENCES share(code), UNIQUE(sid,request_id));' +
  'CREATE TABLE IF NOT EXISTS order_item (order_id TEXT NOT NULL REFERENCES orders(id), sku_id TEXT NOT NULL REFERENCES sku(id), release_id TEXT NOT NULL REFERENCES release(id), name TEXT NOT NULL, color TEXT NOT NULL, price INTEGER NOT NULL, quantity INTEGER NOT NULL, PRIMARY KEY(order_id,release_id));' +
  'CREATE INDEX IF NOT EXISTS order_item_sku ON order_item(sku_id,order_id);' +
  'CREATE TABLE IF NOT EXISTS payment_event (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), amount INTEGER NOT NULL, result TEXT NOT NULL, happened TEXT NOT NULL);'
)

export const get = (sql, ...params) => db.prepare(sql).get(...params)
export const all = (sql, ...params) => db.prepare(sql).all(...params)
export const run = (sql, ...params) => db.prepare(sql).run(...params)
export const json = JSON.stringify
export const parse = JSON.parse
export const now = () => new Date().toISOString()
export const id = (kind) => kind + '-' + randomUUID()
export const token = () => randomBytes(18).toString('base64url')

export function tx(action) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = action()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

export function reserved(skuId) {
  return get("SELECT COALESCE(SUM(i.quantity),0) AS n FROM order_item i JOIN orders o ON o.id=i.order_id WHERE i.sku_id=? AND o.status='pending' AND o.expiry>?", skuId, Date.now()).n
}

export function expireOrders() {
  run("UPDATE orders SET status='expired',payment_status='expired' WHERE status='pending' AND expiry<=?", Date.now())
}

export const paymentMode = process.env.PAYMENT_MODE || (process.env.DEMO_MODE === '1' || (process.env.DEMO_MODE !== '0' && process.env.NODE_ENV !== 'production') ? 'test' : 'unconfigured')
export const demo = process.env.DEMO_MODE === '1' || (process.env.DEMO_MODE !== '0' && process.env.NODE_ENV !== 'production')

run('INSERT OR IGNORE INTO invite_history SELECT sid,store,code,happened,expiry FROM invite')
run('INSERT OR IGNORE INTO settings VALUES(?,?)', 'customerCookieKey', token())
export const customerCookieKey = get('SELECT value FROM settings WHERE key=?', 'customerCookieKey').value

const seedStore = [
  ['main', '戴么眼镜 · 总店', null],
  ['branch', '戴么眼镜 · 城南门店', 'main'],
]

if (demo || process.env.SEED_SAMPLE_DATA === '1') tx(() => {
  const seeded = get('SELECT value FROM settings WHERE key=?', 'demoLoaded')
  if (seeded?.value === '3') return
  for (const [store, name, parent] of seedStore) {
    run('INSERT OR IGNORE INTO store(id,name,parent) VALUES(?,?,?)', store, name, parent)
  }
  const manifestFile = path.join(root, 'public', 'samples', 'manifest.json')
  const manifest = existsSync(manifestFile) ? parse(readFileSync(manifestFile, 'utf8')) : {}
  const samples = [
    { id: 'seed-sun', slug: 'sun', sku: 'DM-S01', name: '板材太阳款', color: '曜石黑', category: '板材', price: 399,
      dimensions: { a: 47, b: 36.9, dbl: 23, temple: 145, width: null }, fitMin: 135, fitMax: 146, fitPenalty: 4, stock: 24,
      description: '厚边方框与渐变镜片，金色镜腿饰件。' },
    { id: 'seed-metal', slug: 'metal', sku: 'DM-M02', name: '金属款', color: '枪灰', category: '金属', price: 329,
      dimensions: { a: 52, b: 38.3, dbl: 17, temple: 140, width: 131.946 }, fitMin: 126, fitMax: 136, fitPenalty: 4, stock: 16,
      description: '轻薄金属镜框，可在详情查看工程图与 3D 视角。' },
  ]
  for (const sample of samples) {
    const detail = manifest.models?.[sample.slug] || {}
    const files = detail.files || {}
    const { id: skuId, slug, stock, ...fields } = sample
    const cover = files.hero || files.cover || '/samples/' + slug + '-cover.webp'
    const snapshot = {
      ...fields, dimensions: { ...fields.dimensions, ...detail.specificationMm, width: detail.measurements?.frame ?? fields.dimensions.width },
      isNew: slug === 'sun', catalogOpen: true, verified: false, cover, model: files.glb || '/samples/' + slug + '.glb', modelPreview: files.mobileGlb,
      images: [['angle', 'angle.webp'], ['front', 'front.webp'], ['side', 'side.webp'], ['detail', 'detail.webp'],
        ['工程图', 'cad.png', 'cad'], ['尺寸标注', 'annotated.jpg', 'annotated']].map(([view, file, key]) => ({
        url: files[key || view] || '/samples/' + slug + '-' + file, view,
      })),
      modelMap: {
        scaleMmPerUnit: detail.millimetresPerUnit,
        rotationDegrees: [0, 0, 0], orientation: detail.orientation, meshNodes: detail.meshNodes,
        tryOnOverlay: files.tryon || '/samples/' + slug + '-tryon.webp',
      },
      storeId: 'main', sourceStoreId: 'main', skuId,
    }
    const versionId = slug + '-initial'
    const releaseId = slug + '-v1'
    if (seeded) {
      const fixSeed = (key, version, fixedDraft) => {
        const initial = get('SELECT snapshot FROM version WHERE id=? AND hash=?', version, 'seed')
        if (!initial) return
        run('UPDATE sku SET draft=? WHERE id=? AND draft=?', json(fixedDraft), key, initial.snapshot)
        run('UPDATE version SET snapshot=? WHERE id=?', json(fixedDraft), version)
      }
      fixSeed(skuId, versionId, snapshot)
      if (slug === 'sun') fixSeed('seed-branch-sun', 'branch-sun-initial', { ...snapshot,storeId:'branch',skuId:'seed-branch-sun',sku:'CN-S01' })
      continue
    }
    run('INSERT INTO sku VALUES(?,?,?,?,?,?,?,?,?)', skuId, 'main', 'main', null, sample.sku, stock, json(snapshot), now(), now())
    run('INSERT INTO version VALUES(?,?,?,?,?,?)', versionId, skuId, 1, 'seed', json(snapshot), now())
    run('INSERT INTO release VALUES(?,?,?,?,?)', releaseId, versionId, 1, now(), null)
    run('INSERT INTO task VALUES(?,?,?,?,?,?,?,?,?)', id('task'), versionId, 'site', 'site_success', '独立站版本可访问', 1, 'local', releaseId, now())
    if (slug === 'sun') {
      const branchId = 'seed-branch-sun'
      const branch = { ...snapshot, storeId: 'branch', skuId: branchId, sku: 'CN-S01' }
      run('INSERT INTO sku VALUES(?,?,?,?,?,?,?,?,?)', branchId, 'branch', 'main', skuId, branch.sku, 6, json(branch), now(), now())
      run('INSERT INTO version VALUES(?,?,?,?,?,?)', 'branch-sun-initial', branchId, 1, 'seed', json(branch), now())
      run('INSERT INTO release VALUES(?,?,?,?,?)', 'sun-branch-v1', 'branch-sun-initial', 1, now(), null)
      run('INSERT INTO task VALUES(?,?,?,?,?,?,?,?,?)', id('task'), 'branch-sun-initial', 'site', 'site_success', '独立站版本可访问', 1, 'local', 'sun-branch-v1', now())
    }
  }
  if (!seeded) {
    run('INSERT INTO promoter VALUES(?,?,?,?,?,?,?)', 'demo-main', 'main', '示例推广员', 1, 72, 'promoter-main', now())
    run('INSERT INTO campaign VALUES(?,?,?,?,?,?,?,?,?,?,?)', 'main-first-try', 'main', '试戴分享积分', 1, 'visit', 'points', 10, 5, 50, 72, now())
    run('INSERT INTO campaign VALUES(?,?,?,?,?,?,?,?,?,?,?)', 'branch-first-try', 'branch', '城南分享积分', 1, 'visit', 'points', 10, 5, 50, 72, now())
  }
  run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'demoLoaded', manifest.models?.metal?.files?.mobileGlb ? '3' : manifest.models?.sun?.files ? '2' : '1')
})
