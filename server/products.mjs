import { createHash } from 'node:crypto'
import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import AdmZip from 'adm-zip'
import QRCode from 'qrcode'
import { all, get, run, fail, now, tx, id, reserved, parse, json, root, assets } from './db.mjs'
import { siteBase } from './security.mjs'

export const channels = {
  site: '独立站', taobao: '淘宝天猫', jd: '京东', pdd: '拼多多', douyin: '抖音',
}
const keys = ['name', 'sku', 'color', 'category', 'description', 'price', 'dimensions', 'verified', 'fitMin', 'fitMax', 'fitPenalty', 'cover', 'model', 'modelPreview', 'tryOnOverlay', 'images', 'colors', 'modelMap', 'snapshot', 'componentMap', 'validation', 'renders', 'isNew', 'catalogOpen', 'channelFields']
const dims = ['a', 'b', 'dbl', 'temple', 'width']
const sampleUrl = /^\/samples\/[a-zA-Z0-9/_-]+\.[a-zA-Z0-9]+$/
const uploadUrl = /^\/api\/assets\/(asset-[a-f0-9-]+)$/

export function decimal(value, label, maximum = 2000) {
  if (value === '' || value == null) return null
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0 || amount > maximum) fail(400, label + '无效')
  return amount
}

export function whole(value, label, min = 0, max = 10_000) {
  const n = Number(value)
  if (value === '' || value == null || !Number.isSafeInteger(n) || n < min || n > max) fail(400, label + '无效')
  return n
}

export function label(value, maxLength = 100) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : ''
}

function draftFields(body, previous = {}) {
  const fields = { ...previous }
  for (const key of keys) {
    if (Object.hasOwn(body, key)) fields[key] = body[key]
  }
  fields.name = label(fields.name)
  fields.sku = label(fields.sku, 64)
  if (!fields.name || !fields.sku) fail(400, '请填写款名和 SKU 编码')
  for (const key of ['color', 'category', 'description']) fields[key] = label(fields[key], key === 'description' ? 2000 : 100)
  fields.price = decimal(fields.price, '售价', 1_000_000)
  fields.fitMin = decimal(fields.fitMin, '推荐面宽下限')
  fields.fitMax = decimal(fields.fitMax, '推荐面宽上限')
  if (fields.fitMin !== null && fields.fitMax !== null && fields.fitMin > fields.fitMax) fail(400, '推荐面宽下限超过上限')
  fields.fitPenalty = decimal(fields.fitPenalty, '匹配扣分系数', 100) ?? 4
  fields.dimensions = Object.fromEntries(dims.map(key => [key, decimal(fields.dimensions?.[key], '规格 ' + key)]))
  fields.verified = fields.verified === true && dims.every(key => fields.dimensions[key] > 0)
  fields.isNew = fields.isNew === true
  fields.catalogOpen = fields.catalogOpen === true
  for (const key of ['cover', 'model', 'modelPreview', 'tryOnOverlay']) {
    fields[key] = label(fields[key], 400)
    if (fields[key] && !localAsset(fields[key])) fail(400, '商品素材请从工作台上传或选择样例')
  }
  if (fields.modelMap?.tryOnOverlay && !localAsset(fields.modelMap.tryOnOverlay)) fail(400, '试戴素材请从工作台上传或选择样例')
  if (fields.modelPreview && !fields.model) fail(400, '需先关联原始 3D 模型')
  if (fields.modelPreview && sampleUrl.test(fields.modelPreview) && !fields.modelPreview.endsWith('.glb')) fail(400, '移动端预览需为 GLB')
  fields.images = Array.isArray(fields.images) ? fields.images.slice(0, 30).map(image => ({
    url: label(image?.url, 400), view: label(image?.view || image?.label, 60) || '商品图片',
  })).filter(image => image.url) : []
  if (fields.images.some(image => !localAsset(image.url))) fail(400, '商品图片请从工作台上传或选择样例')
  return fields
}

function localAsset(url) {
  return uploadUrl.test(url) || sampleUrl.test(url)
}

export function skuFor(idValue) {
  const row = get('SELECT * FROM sku WHERE id=?', idValue)
  if (!row) fail(404, 'SKU 不存在')
  return row
}

export function storeFor(idValue) {
  const row = get('SELECT * FROM store WHERE id=?', idValue)
  if (!row) fail(404, '门店不存在')
  return row
}

export function available(row) {
  return Math.max(0, row.stock - reserved(row.id))
}

export function describeSku(row) {
  const versions = all('SELECT version.id,version.number,version.created,release.id AS releaseId,release.active FROM version LEFT JOIN release ON release.version_id=version.id WHERE sku_id=? ORDER BY version.number DESC', row.id)
  return {
    ...parse(row.draft), id: row.id, skuId: row.id, storeId: row.store,
    sourceStoreId: row.source_store, sourceSkuId: row.source_sku, stock: row.stock,
    available: available(row), versions, updated: row.updated,
  }
}

function writeSku(storeId, body, existing) {
  const fields = draftFields(body, existing ? parse(existing.draft) : {})
  const stock = Object.hasOwn(body, 'stock') ? whole(body.stock, '库存', 0, 1_000_000) : existing?.stock || 0
  const skuId = existing?.id || id('sku')
  const source = existing?.source_store || storeId
  const snapshotDraft = { ...fields, storeId, sourceStoreId: source, skuId }
  const collision = get('SELECT id FROM sku WHERE store=? AND code=? AND id!=?', storeId, fields.sku, skuId)
  if (collision) fail(409, '本店已存在同编码 SKU')
  if (stock < reserved(skuId)) fail(409, '库存低于待支付订单占用量')
  if (existing) {
    run('UPDATE sku SET code=?,stock=?,draft=?,updated=? WHERE id=?', fields.sku, stock, json(snapshotDraft), now(), skuId)
  } else {
    run('INSERT INTO sku VALUES(?,?,?,?,?,?,?,?,?)', skuId, storeId, source, null, fields.sku, stock, json(snapshotDraft), now(), now())
  }
  return skuId
}

export function saveSku(storeId, body, existing) {
  storeFor(storeId)
  const skuId = tx(() => writeSku(storeId, body, existing))
  return describeSku(skuFor(skuId))
}

export function syncWorkbenchSku(storeId, body) {
  storeFor(storeId)
  if (!body?.production || typeof body.production !== 'object' || Array.isArray(body.production)) fail(400, '工作台商品资料无效')
  const code = label(body.production.sku, 64)
  const projectId = label(body.projectId, 100)
  if (!projectId) fail(400, '工作台款式编号缺失')
  const productionKeys = ['name', 'sku', 'color', 'category', 'dimensions', 'verified', 'cover', 'model', 'modelPreview', 'tryOnOverlay', 'images', 'modelMap', 'snapshot', 'componentMap', 'validation', 'renders']
  const commerceKeys = ['price', 'stock', 'fitMin', 'fitMax', 'fitPenalty', 'isNew', 'catalogOpen']
  const skuId = tx(() => {
    const linked = body.skuId ? get('SELECT * FROM sku WHERE id=?', body.skuId) : null
    if (linked && linked.store !== storeId) fail(403, '当前门店无法同步此 SKU')
    const existing = linked || get('SELECT * FROM sku WHERE store=? AND code=?', storeId, code)
    const production = Object.fromEntries(productionKeys.filter(key => Object.hasOwn(body.production, key)).map(key => [key, body.production[key]]))
    const explicitCommerce = body.commerce && typeof body.commerce === 'object' && !Array.isArray(body.commerce) ? body.commerce : {}
    const defaults = !existing && body.initialCommerce && typeof body.initialCommerce === 'object' && !Array.isArray(body.initialCommerce) ? body.initialCommerce : {}
    const commerceInput = { ...defaults, ...explicitCommerce }
    const commerce = Object.fromEntries(commerceKeys.filter(key => Object.hasOwn(commerceInput, key)).map(key => [key, commerceInput[key]]))
    const fields = draftFields({ ...production, ...commerce }, existing ? parse(existing.draft) : {})
    collectVersionAssets(fields, existing || { store: storeId, source_sku: null })
    return writeSku(storeId, { ...production, ...commerce }, existing)
  })
  const sku = describeSku(skuFor(skuId))
  return { sku, savedAt: sku.updated, projectId }
}

export function catalogFor(storeId) {
  const store = storeFor(storeId)
  if (!store.parent) return []
  return all('SELECT * FROM sku WHERE store=? ORDER BY created DESC', store.parent)
    .filter(row => parse(row.draft).catalogOpen && get('SELECT id FROM version WHERE sku_id=?', row.id))
    .map(row => {
      const version = get('SELECT id,number,snapshot FROM version WHERE sku_id=? ORDER BY number DESC LIMIT 1', row.id)
      return {
        ...parse(version.snapshot), id: row.id, sourceStoreId: row.store, versionId: version.id, versionNumber: version.number,
        selected: Boolean(get('SELECT id FROM sku WHERE source_sku=? AND store=?', row.id, storeId)),
      }
    })
}

export function selectFromCatalog(storeId, sourceId, body) {
  const source = catalogFor(storeId).find(row => row.id === sourceId)
  if (!source) fail(404, '上级门店未开放该选品')
  const newId = tx(() => {
    const previous = get('SELECT id FROM sku WHERE source_sku=? AND store=?', sourceId, storeId)
    if (previous) return previous.id
    const skuId = id('sku')
    const fields = draftFields({ sku: label(body?.sku, 64) || ('CN-' + source.sku) }, source)
    if (get('SELECT id FROM sku WHERE store=? AND code=?', storeId, fields.sku)) fail(409, '本店已存在同编码 SKU')
    const draft = { ...fields, id: undefined, versionId: undefined, versionNumber: undefined, selected: undefined, storeId, sourceStoreId: source.sourceStoreId, skuId, catalogOpen: false }
    run('INSERT INTO sku VALUES(?,?,?,?,?,?,?,?,?)', skuId, storeId, source.sourceStoreId, sourceId, fields.sku, 0, json(draft), now(), now())
    return skuId
  })
  return describeSku(skuFor(newId))
}

function mediaId(url) {
  return typeof url === 'string' ? url.match(uploadUrl)?.[1] : null
}

function collectVersionAssets(snapshot, row) {
  const media = [snapshot.cover, snapshot.model, snapshot.modelPreview, snapshot.tryOnOverlay, snapshot.modelMap?.tryOnOverlay, ...snapshot.images.map(i => i.url)]
  return [...new Set(media.map(mediaId).filter(Boolean))].map(assetId => {
    const asset = get('SELECT * FROM asset WHERE id=?', assetId)
    if (!asset) fail(400, '确认失败，商品引用的原始素材已不存在')
    if (assetId === mediaId(snapshot.modelPreview) && asset.type !== 'model/gltf-binary') fail(400, '移动端预览需为 GLB')
    const allowedSource = row.source_sku && get(
      'SELECT va.asset_id FROM version_asset va JOIN version v ON va.version_id=v.id WHERE v.sku_id=? AND va.asset_id=?',
      row.source_sku, assetId
    )
    if (asset.store !== row.store && !allowedSource) fail(403, '商品引用了当前门店无权访问的素材')
    return assetId
  })
}

export function confirmSku(row) {
  return tx(() => {
    const snapshot = parse(row.draft)
    if (snapshot.price == null || snapshot.price <= 0) fail(400, '确认前请填写大于零的商品售价')
    if (!snapshot.cover && !snapshot.images?.length) fail(400, '确认前请关联至少一张展示图')
    const versionAssets = collectVersionAssets(snapshot, row)
    const hash = createHash('sha256').update(json(snapshot)).digest('hex')
    const previous = get('SELECT * FROM version WHERE sku_id=? ORDER BY number DESC LIMIT 1', row.id)
    if (previous?.hash === hash) return presentVersion(previous)
    const vId = id('version')
    const number = (previous?.number || 0) + 1
    run('INSERT INTO version VALUES(?,?,?,?,?,?)', vId, row.id, number, hash, json(snapshot), now())
    for (const assetId of versionAssets) run('INSERT INTO version_asset VALUES(?,?)', vId, assetId)
    return presentVersion(get('SELECT * FROM version WHERE id=?', vId))
  })
}

function presentVersion(row) {
  return { ...row, snapshot: parse(row.snapshot) }
}

export function versionFor(vId) {
  const row = get('SELECT v.*, s.store, s.source_store AS sourceStoreId FROM version v JOIN sku s ON v.sku_id=s.id WHERE v.id=?', vId)
  if (!row) fail(404, '确认版本不存在')
  return presentVersion(row)
}

export function releaseFor(rId, active = true) {
  const row = get('SELECT r.*,v.snapshot,v.number,v.sku_id,s.store,s.source_store,s.stock FROM release r JOIN version v ON v.id=r.version_id JOIN sku s ON s.id=v.sku_id WHERE r.id=?', rId)
  if (!row) fail(404, '商品版本不存在')
  if (active && !row.active) fail(410, '此商品发布版本已撤回')
  return row
}

function releaseAsset(releaseId, url) {
  const assetId = mediaId(url)
  return assetId ? '/api/public/releases/' + releaseId + '/assets/' + assetId : url
}

export function productFor(row) {
  const snapshot = parse(row.snapshot)
  const store = storeFor(row.store)
  return {
    id: row.id, skuId: row.sku_id, storeId: row.store, storeName: store.name, sourceStoreId: row.source_store,
    version: row.number, sku: snapshot.sku, name: snapshot.name, color: snapshot.color, category: snapshot.category,
    description: snapshot.description, price: snapshot.price, stock: available({ id: row.sku_id, stock: row.stock }),
    isNew: snapshot.isNew, dimensions: snapshot.dimensions, verified: snapshot.verified,
    fitMin: snapshot.fitMin, fitMax: snapshot.fitMax, fitPenalty: snapshot.fitPenalty,
    colors: snapshot.colors, modelMap: snapshot.modelMap ? { ...snapshot.modelMap, tryOnOverlay: releaseAsset(row.id, snapshot.modelMap.tryOnOverlay) } : null, snapshot: snapshot.snapshot,
    tryOnOverlay: releaseAsset(row.id, snapshot.tryOnOverlay || snapshot.modelMap?.tryOnOverlay),
    cover: releaseAsset(row.id, snapshot.cover), model: releaseAsset(row.id, snapshot.model),
    modelPreview: releaseAsset(row.id, snapshot.modelPreview),
    images: snapshot.images.map(image => ({ ...image, url: releaseAsset(row.id, image.url) })),
  }
}

export function shopFor(storeId) {
  const { id: store, name } = storeFor(storeId)
  const releaseRows = all('SELECT r.id,v.sku_id FROM release r JOIN version v ON v.id=r.version_id JOIN sku s ON s.id=v.sku_id WHERE r.active=1 AND s.store=? ORDER BY v.number DESC,r.created DESC', store)
  const products = new Map()
  for (const row of releaseRows) {
    if (!products.has(row.sku_id)) products.set(row.sku_id, productFor(releaseFor(row.id)))
  }
  return { store: { id: store, name }, products: [...products.values()] }
}

export function isPublishedSample(url) {
  if (!sampleUrl.test(url) || url.endsWith('.json')) return false
  return Boolean(get(`
    SELECT 1 FROM release r JOIN version v ON v.id=r.version_id
    WHERE r.active=1 AND (
      ? IN (
        json_extract(v.snapshot, '$.cover'),
        json_extract(v.snapshot, '$.model'),
        json_extract(v.snapshot, '$.modelPreview'),
        json_extract(v.snapshot, '$.tryOnOverlay'),
        json_extract(v.snapshot, '$.modelMap.tryOnOverlay')
      )
      OR EXISTS (
        SELECT 1 FROM json_each(v.snapshot, '$.images') image
        WHERE json_extract(image.value, '$.url')=?
      )
    ) LIMIT 1
  `, url, url))
}

export function releaseLinks(req, releaseId) {
  return {
    id: releaseId, url: siteBase(req) + '/p/' + releaseId,
    qrUrl: '/api/public/releases/' + releaseId + '/qr.png',
    zipUrl: '/api/public/releases/' + releaseId + '/package.zip',
    environment: siteBase(req).startsWith('https://') ? 'configured_https' : 'local',
  }
}

function readMedia(url) {
  const assetId = mediaId(url)
  if (assetId) {
    const asset = get('SELECT name FROM asset WHERE id=?', assetId)
    const file = path.join(assets, assetId)
    if (asset && existsSync(file)) return { name: asset.name, bytes: readFileSync(file) }
  }
  if (sampleUrl.test(url)) {
    const file = path.join(root, 'public', url)
    if (existsSync(file)) return { name: path.basename(file), bytes: readFileSync(file) }
  }
  return null
}

export async function zipFor(req, version, releaseId, channel) {
  const snapshot = version.snapshot
  const zip = new AdmZip()
  const inventory = []
  const media = [snapshot.model, snapshot.cover, snapshot.tryOnOverlay, snapshot.modelMap?.tryOnOverlay, ...snapshot.images.map(image => image.url)].filter(Boolean)
  let index = 0
  for (const url of new Set(media)) {
    const item = readMedia(url)
    if (!item) continue
    index += 1
    const folder = url === snapshot.model ? 'model/' : 'renders/'
    const entry = folder + index + '-' + path.basename(item.name)
    zip.addFile(entry, item.bytes)
    inventory.push({ url, file: entry })
  }
  zip.addFile('specification.json', Buffer.from(json({
    version: version.id, sku: snapshot.sku, name: snapshot.name, color: snapshot.color, price: snapshot.price,
    dimensions: snapshot.dimensions, verified: snapshot.verified, modelMap: snapshot.modelMap,
    renderSettings: snapshot.snapshot, channel, channelFields: channel ? snapshot.channelFields?.[channel] : undefined,
    assets: inventory,
  })))
  if (releaseId) {
    const url = releaseLinks(req, releaseId).url
    zip.addFile('showcase.url', Buffer.from('[InternetShortcut]\r\nURL=' + url + '\r\n'))
    zip.addFile('showcase.txt', Buffer.from(url + '\n'))
    zip.addFile('qrcode.png', await qrFor(url))
  }
  return zip.toBuffer()
}

export const qrFor = (url) => QRCode.toBuffer(url, { width: 400, margin: 3, errorCorrectionLevel: 'M' })

export function publishedAsset(releaseId, assetId) {
  const row = releaseFor(releaseId)
  const asset = get('SELECT a.* FROM asset a JOIN version_asset va ON va.asset_id=a.id WHERE va.version_id=? AND a.id=?', row.version_id, assetId)
  if (!asset) fail(404, '该发布版本无此商品素材')
  return asset
}

