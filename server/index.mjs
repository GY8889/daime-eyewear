import express from 'express'
import multer from 'multer'
import AdmZip from 'adm-zip'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { get, all, run, fail, now, id, parse, json, root, data, assets, demo, paymentMode, expireOrders } from './db.mjs'
import { context, login, shareAccess, logout, protectOrigin, getOperator, requireOperator, getCustomer, siteBase } from './security.mjs'
import {
  catalogFor, selectFromCatalog, saveSku, syncWorkbenchSku, describeSku, skuFor, confirmSku, versionFor, releaseFor,
  productFor, shopFor, releaseLinks, qrFor, zipFor, publishedAsset, isPublishedSample, channels,
} from './products.mjs'
import { listTasks, publish, withdraw } from './channels.mjs'
import {
  newPromoter, promoterFor, setPromoter, promoterLink, growthOverview, setCampaign,
  shareFor, createShare, shareClientEvent, shareImage, visit,
} from './growth.mjs'
import { newOrder, orderFor, showOrder, startPayment, refreshPayment, settle, cancelOrder, listOrders } from './orders.mjs'

import registerStepPreview from './step-route.mjs'

const app = express()
app.disable('x-powered-by')
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 'loopback')
app.use('/api', express.json({ limit: '12mb' }), protectOrigin)
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  next()
})

registerStepPreview(app)

const incoming = path.join(data, 'incoming')
mkdirSync(incoming, { recursive: true })
const upload = multer({ dest: incoming, limits: { fileSize: 80 * 1024 * 1024, files: 1, fields: 5 } })
const mimeTypes = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.pdf': 'application/pdf', '.dwg': 'application/octet-stream', '.cdr': 'application/octet-stream',
  '.step': 'application/octet-stream', '.stp': 'application/octet-stream', '.fbx': 'application/octet-stream',
  '.dxf': 'application/octet-stream', '.xls': 'application/octet-stream', '.docx': 'application/octet-stream',
}

function recognize(file, type, extension) {
  const bytes = readFileSync(file)
  const ascii = bytes.subarray(0, 16).toString('latin1')
  if (type === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  if (type === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (type === 'image/webp') return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP'
  if (type === 'model/gltf-binary') return bytes.length >= 20 && ascii.startsWith('glTF') && bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length
  if (type === 'model/gltf+json') {
    try { return String(JSON.parse(bytes.toString('utf8')).asset?.version).startsWith('2.') } catch { return false }
  }
  if (type === 'application/pdf') return ascii.startsWith('%PDF-')
  if (extension === '.dwg') return /^AC10[0-9]{2}/.test(ascii)
  if (extension === '.cdr') return (ascii.startsWith('RIFF') && ascii.slice(8, 11) === 'CDR') || ascii.startsWith('PK')
  if (extension === '.step' || extension === '.stp') return bytes.subarray(0, 128).toString('utf8').replace(/^\uFEFF/, '').trimStart().startsWith('ISO-10303-21')
  if (extension === '.fbx') return ascii.startsWith('Kaydara FBX') || bytes.subarray(0, 128).toString('utf8').includes('FBX')
  if (extension === '.dxf') return /^\s*0\s+SECTION\b/i.test(bytes.subarray(0, 512).toString('utf8')) || ascii.startsWith('AutoCAD Binary')
  if (extension === '.xls') return bytes.subarray(0, 8).equals(Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]))
  if (extension === '.docx') {
    try {
      const archive = new AdmZip(bytes)
      return !!(archive.getEntry('[Content_Types].xml') && archive.getEntry('word/document.xml'))
    } catch { return false }
  }
  return Boolean(bytes.length)
}

function sendAsset(res, asset) {
  res.setHeader('Content-Type', asset.type)
  if (asset.type === 'application/octet-stream') res.attachment(asset.name).setHeader('Content-Type', asset.type)
  res.sendFile(path.join(assets, asset.id))
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok', demo, paymentMode }))
app.get('/api/manage/context', (req, res) => res.json(context(req, res)))
app.post('/api/manage/login', (req, res) => res.json({ actor: login(req, res) }))
app.post('/api/manage/share-access', (req, res) => res.json({ actor: shareAccess(req, res) }))
app.post('/api/manage/logout', (req, res) => {
  logout(req, res)
  res.json({ ok: true })
})

app.get('/api/manage/workspace', (req, res) => {
  const actor = requireOperator(req, req.query.storeId)
  const row = get('SELECT * FROM workspace WHERE actor=? AND store=?', actor.id, actor.storeId)
  res.json(row ? { draft: parse(row.draft), savedAt: row.updated } : { draft: null })
})

app.put('/api/manage/workspace', (req, res) => {
  const actor = requireOperator(req, req.body?.storeId)
  const draft = req.body?.draft
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) fail(400, '工作台草稿格式无效')
  if (Object.hasOwn(req.body, 'expectedSavedAt')) {
    const row = get('SELECT updated FROM workspace WHERE actor=? AND store=?', actor.id, actor.storeId)
    if ((row?.updated ?? null) !== req.body.expectedSavedAt) fail(409, '工作台资料已更新，请重新读取后再保存')
  }
  const savedAt = now()
  run('INSERT INTO workspace VALUES(?,?,?,?) ON CONFLICT(actor,store) DO UPDATE SET draft=excluded.draft,updated=excluded.updated',
    actor.id, actor.storeId, json(draft), savedAt)
  res.json({ draft, savedAt })
})

app.post('/api/manage/uploads', (req, _res, next) => {
  requireOperator(req)
  next()
}, upload.single('file'), (req, res) => {
  if (!req.file) fail(400, '请选择文件')
  const file = req.file
  const actor = requireOperator(req, req.body?.storeId)
  const original = Buffer.from(file.originalname, 'latin1').toString('utf8')
  const safe = (original.includes('\uFFFD') ? file.originalname : original).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 220)
  const extension = path.extname(safe).toLowerCase()
  const type = mimeTypes[extension]
  const assetId = id('asset')
  const destination = path.join(assets, assetId)
  try {
    if (!type || !recognize(file.path, type, extension)) fail(415, '文件格式或内容不受支持')
    renameSync(file.path, destination)
    run('INSERT INTO asset VALUES(?,?,?,?,?,?,?)', assetId, actor.storeId, actor.id, safe, type, file.size, now())
  } catch (error) {
    if (existsSync(file.path)) unlinkSync(file.path)
    if (existsSync(destination)) unlinkSync(destination)
    throw error
  }
  res.status(201).json({ url: '/api/assets/' + assetId, name: safe, type, size: file.size })
})

app.get('/api/assets/:id', (req, res) => {
  const actor = requireOperator(req)
  const asset = get('SELECT * FROM asset WHERE id=?', req.params.id)
  if (!asset) fail(404, '素材不存在')
  const catalogOpen = get('SELECT 1 FROM version_asset va JOIN version v ON v.id=va.version_id JOIN sku s ON s.id=v.sku_id JOIN store st ON st.parent=s.store WHERE va.asset_id=? AND st.id=? AND (json_extract(s.draft, \'$.catalogOpen\')=1 OR EXISTS(SELECT 1 FROM sku selected WHERE selected.store=st.id AND selected.source_sku=s.id))', asset.id, actor.storeId)
  if (asset.store !== actor.storeId && !catalogOpen) fail(403, '当前门店无法查看此素材')
  sendAsset(res, asset)
})

app.post('/api/manage/photo-ai', async (req, res) => {
  requireOperator(req, req.body?.storeId)
  if (!existsSync(path.join(root, 'server', 'photo-ai.mjs'))) fail(503, 'AI 服务尚未配置')
  const { photoAi } = await import('./photo-ai.mjs')
  await photoAi(req, res)
})

app.get('/api/manage/sku', (req, res) => {
  const actor = requireOperator(req, req.query.storeId)
  const skus = all('SELECT * FROM sku WHERE store=? ORDER BY created DESC', actor.storeId).map(describeSku)
  res.json({ skus, catalog: catalogFor(actor.storeId) })
})

app.post('/api/manage/workbench-sync', (req, res) => {
  const actor = requireOperator(req, req.body?.storeId)
  res.json(syncWorkbenchSku(actor.storeId, req.body || {}))
})

app.post('/api/manage/sku', (req, res) => {
  const actor = requireOperator(req, req.body?.storeId)
  res.status(201).json({ sku: saveSku(actor.storeId, req.body || {}) })
})

app.put('/api/manage/sku/:id', (req, res) => {
  const row = skuFor(req.params.id)
  requireOperator(req, row.store)
  res.json({ sku: saveSku(row.store, req.body || {}, row) })
})

app.post('/api/manage/catalog/:id/select', (req, res) => {
  const actor = requireOperator(req, req.body?.storeId)
  res.status(201).json({ sku: selectFromCatalog(actor.storeId, req.params.id, req.body) })
})

app.post('/api/manage/sku/:id/confirm', (req, res) => {
  const row = skuFor(req.params.id)
  requireOperator(req, row.store, ['admin'])
  res.json({ version: confirmSku(row) })
})

app.get('/api/manage/publish', (req, res) => {
  const actor = requireOperator(req, req.query.storeId)
  res.json({ tasks: listTasks(actor.storeId), channels })
})

app.post('/api/manage/versions/:id/publish', async (req, res) => {
  const version = versionFor(req.params.id)
  requireOperator(req, version.store, ['admin'])
  res.json(await publish(req, version, req.body?.channels, req.body?.retry === true))
})

app.get('/api/manage/versions/:id/package.zip', async (req, res) => {
  const version = versionFor(req.params.id)
  requireOperator(req, version.store)
  const channel = typeof req.query.channel === 'string' && Object.hasOwn(channels, req.query.channel) ? req.query.channel : undefined
  const release = get('SELECT id FROM release WHERE version_id=? AND active=1', version.id)
  res.attachment(version.id + '.zip').send(await zipFor(req, version, release?.id, channel))
})

app.get('/api/manage/releases/:id', (req, res) => {
  const release = releaseFor(req.params.id, false)
  requireOperator(req, release.store)
  res.json({ release: { ...releaseLinks(req, release.id), active: Boolean(release.active) } })
})

app.delete('/api/manage/releases/:id', (req, res) => {
  const release = releaseFor(req.params.id, false)
  requireOperator(req, release.store, ['admin'])
  withdraw(release)
  res.json({ withdrawn: true })
})

app.get('/api/manage/growth', (req, res) => {
  const actor = requireOperator(req, req.query.storeId, ['admin', 'staff', 'promoter'])
  res.json(growthOverview(req, actor))
})

app.post('/api/manage/promoters', (req, res) => {
  const actor = requireOperator(req, req.body?.storeId, ['admin'])
  res.status(201).json({ promoter: promoterLink(req, newPromoter(actor.storeId, req.body)) })
})

app.put('/api/manage/promoters/:code', (req, res) => {
  const promoter = promoterFor(req.params.code)
  requireOperator(req, promoter.store, ['admin'])
  res.json({ promoter: promoterLink(req, setPromoter(promoter, req.body || {})) })
})

app.get('/api/manage/promoters/:code/qr.png', async (req, res) => {
  const promoter = promoterFor(req.params.code)
  const actor = requireOperator(req, promoter.store, ['admin', 'staff', 'promoter'])
  if (actor.role === 'promoter' && actor.id !== promoter.actor) fail(403, '推广员只能查看自己的二维码')
  res.type('png').send(await qrFor(promoterLink(req, promoter).url))
})

app.post('/api/manage/campaigns', (req, res) => {
  const actor = requireOperator(req, req.body?.storeId, ['admin'])
  res.status(201).json({ campaign: setCampaign(actor.storeId, req.body) })
})

app.put('/api/manage/campaigns/:id', (req, res) => {
  const campaign = get('SELECT * FROM campaign WHERE id=?', req.params.id)
  if (!campaign) fail(404, '活动不存在')
  requireOperator(req, campaign.store, ['admin'])
  res.json({ campaign: setCampaign(campaign.store, req.body || {}, campaign) })
})

app.get('/api/manage/orders', (req, res) => {
  const actor = requireOperator(req, req.query.storeId)
  res.json({ orders: listOrders(actor.storeId) })
})

app.post('/api/manage/orders/:id/cancel', (req, res) => {
  const order = orderFor(req.params.id)
  requireOperator(req, order.store)
  res.json({ order: cancelOrder(order.id) })
})

app.get('/api/public/session', (req, res) => {
  getCustomer(req, res)
  res.json({ ready: true })
})

app.get('/api/public/shops/:id', (req, res) => res.json(shopFor(req.params.id)))
app.get('/api/public/releases/:id', (req, res) => res.json({ product: productFor(releaseFor(req.params.id)) }))

app.get('/api/public/releases/:id/assets/:asset', (req, res) => sendAsset(res, publishedAsset(req.params.id, req.params.asset)))

app.get('/api/public/releases/:id/qr.png', async (req, res) => {
  const release = releaseFor(req.params.id)
  res.type('png').send(await qrFor(releaseLinks(req, release.id).url))
})

app.get('/api/public/releases/:id/package.zip', async (req, res) => {
  const release = releaseFor(req.params.id)
  res.attachment(release.id + '.zip').send(await zipFor(req, versionFor(release.version_id), release.id))
})

app.post('/api/public/visit', (req, res) => res.json(visit(getCustomer(req, res), req.body || {}, getOperator(req))))

app.post('/api/public/shares', (req, res) => res.status(201).json(createShare(req, getCustomer(req, res), req.body || {})))

app.get('/api/public/shares/:code', (req, res) => {
  const share = shareFor(req.params.code)
  releaseFor(share.release_id)
  res.json({ code: share.code, releaseId: share.release_id, imageUrl: share.image ? '/api/public/shares/' + share.code + '/card.jpg' : null })
})

app.get('/api/public/shares/:code/card.jpg', (req, res) => res.type('jpg').send(shareImage(shareFor(req.params.code))))

app.post('/api/public/shares/:code/events', (req, res) => res.json(shareClientEvent(shareFor(req.params.code), getCustomer(req, res), req.body?.event)))

app.delete('/api/public/shares/:code', (req, res) => {
  const share = shareFor(req.params.code, false)
  if (share.owner !== getCustomer(req, res)) fail(404, '分享链接不存在')
  run('UPDATE share SET active=0,image=NULL WHERE code=?', share.code)
  res.json({ revoked: true })
})

app.post('/api/public/orders', (req, res) => res.status(201).json({ order: newOrder(getCustomer(req, res), req.body || {}) }))
app.get('/api/public/orders/:id', async (req, res) => res.json({ order: await refreshPayment(req.params.id, getCustomer(req, res)) }))

app.post('/api/public/orders/:id/pay', async (req, res) => res.json({ order: await startPayment(req.params.id, getCustomer(req, res), req.body) }))
app.post('/api/public/orders/:id/cancel', (req, res) => res.json({ order: cancelOrder(req.params.id, getCustomer(req, res)) }))

app.post('/api/payment/callback', (req, res) => {
  const order = settle(req.body, req.get('x-payment-signature'))
  res.json({ status: 'accepted', orderId: order.id, paymentStatus: order.paymentStatus })
})

app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }))
app.use('/samples', (req, res, next) => {
  if (!demo && !isPublishedSample('/samples' + req.path)) {
    res.setHeader('Cache-Control', 'private, no-store')
    requireOperator(req)
  }
  next()
}, express.static(path.join(root, 'public', 'samples')))
for (const directory of ['portraits', 'vision']) {
  app.use('/' + directory, express.static(path.join(root, 'public', directory)))
}
const dist = path.join(root, 'dist')
if (existsSync(path.join(dist, 'index.html'))) {
  app.use(express.static(dist))
  app.get(/^(?!\/api(?:\/|$)).*$/, (_req, res) => res.sendFile(path.join(dist, 'index.html')))
}
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: '单个文件不能超过 80 MB' })
  if (error.type === 'entity.too.large') return res.status(413).json({ error: '请求内容过大' })
  const status = error.status || 500
  if (status >= 500 && !error.status) console.error(error)
  res.status(status).json({ error: status >= 500 && !error.status ? '服务器暂时无法处理请求' : error.message })
})



const sweeper = setInterval(expireOrders, 15_000)
sweeper.unref()
const port = Number(process.env.PORT) || 8787
app.listen(port, process.env.HOST || '0.0.0.0', () => console.log('戴么眼镜 API http://localhost:' + port))

export { app }
