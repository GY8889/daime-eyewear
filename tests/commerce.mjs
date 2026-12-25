import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import path from 'node:path'
import { tmpdir } from 'node:os'
import AdmZip from 'adm-zip'

const portProbe = createServer()
portProbe.listen(0, '127.0.0.1')
await once(portProbe, 'listening')
const port = portProbe.address().port
portProbe.close()
const base = 'http://127.0.0.1:' + port
const data = mkdtempSync(path.join(tmpdir(), 'daime-commerce-'))
const secret = 'acceptance-callback-key'
const env = {
  ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: data, DEMO_MODE: '1',
  PAYMENT_MODE: 'test', PAYMENT_CALLBACK_SECRET: secret, ORDER_HOLD_MS: '3000', PUBLIC_BASE_URL: base,
}
for (const key of Object.keys(env)) {
  if (/^CHANNEL_/.test(key)) delete env[key]
}
const processApi = spawn(process.execPath, ['server/index.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
processApi.stderr.on('data', chunk => process.stderr.write(chunk))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
function client() {
  const cookies = {}
  return async (url, method = 'GET', body, expected = 200, custom = {}) => {
    const hdr = { ...custom }
    if (Object.keys(cookies).length) hdr.cookie = Object.entries(cookies).map(([k,v]) => k + '=' + v).join('; ')
    if (body && !(body instanceof FormData)) hdr['content-type'] = 'application/json'
    const result = await fetch(base + url, { method, headers: hdr, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined })
    for (const header of result.headers.getSetCookie()) {
      const [key, value] = header.split(';')[0].split('=')
      cookies[key] = value
    }
    const type = result.headers.get('content-type') || ''
    const payload = type.includes('application/json') ? await result.json() : Buffer.from(await result.arrayBuffer())
    if (expected != null) assert.equal(result.status, expected, url + ' ' + JSON.stringify(payload).slice(0, 250))
    return expected == null ? { status: result.status, payload } : payload
  }
}

try {
  for (let tries = 0; tries < 70; tries += 1) {
    try {
      if ((await fetch(base + '/api/health')).ok) break
    } catch {}
    if (tries === 69) throw new Error('API 启动超时')
    await sleep(100)
  }
  const root = client(), branch = client(), staff = client(), guest = client(), privateGuest = client(), unknown = client()
  const mg = '/api/manage/'
  const pub = '/api/public/'
  assert.equal((await root(mg + 'context')).actor.id, 'admin-main')
  await branch(mg + 'login', 'POST', {id:'admin-branch'})
  await staff(mg + 'login', 'POST', {id:'staff-branch'})
  await unknown(mg + 'sku?storeId=main', 'GET', null, 401)
  await branch(mg + 'sku?storeId=main', 'GET', null, 403)
  await root(mg + 'sku?storeId=branch', 'GET', null, 403)

  const shop = await guest(pub + 'shops/main')
  assert.equal(shop.products.length, 2)
  const sun = (await guest(pub + 'releases/sun-v1')).product
  assert.deepEqual({a:sun.dimensions.a,b:sun.dimensions.b,dbl:sun.dimensions.dbl,temple:sun.dimensions.temple}, {a:47,b:36.9,dbl:23,temple:145})
  assert.equal(sun.model, '/samples/sun.glb')
  const metal = (await guest(pub + 'releases/metal-v1')).product
  assert.equal(metal.model, '/samples/metal.glb')
  assert.equal(metal.modelPreview, '/samples/metal-mobile.glb')
  assert((await guest(metal.modelPreview)).length < (await guest(metal.model)).length)
  assert(sun.modelMap.scaleMmPerUnit > 0)
  assert(sun.cover.endsWith('.webp'))
  assert((await guest(sun.model)).subarray(0,4).equals(Buffer.from('glTF')))
  assert((await guest(pub + 'releases/sun-v1/qr.png')).subarray(1,4).equals(Buffer.from('PNG')))
  const zip = new AdmZip(await guest(pub + 'releases/sun-v1/package.zip'))
  assert(zip.getEntry('qrcode.png'))
  assert(zip.getEntry('specification.json'))
  assert(zip.getEntries().some(item => item.entryName.startsWith('model/') && item.entryName.endsWith('.glb')))
  assert.equal(zip.readAsText('showcase.txt').trim(), base + '/p/sun-v1')
  console.log('通过 公开商品、真实 GLB、二维码与 ZIP')

  const latest = await staff(mg + 'catalog/seed-metal/select', 'POST', {storeId:'branch'}, 201)
  assert.equal(latest.sku.sourceStoreId, 'main')
  await staff(mg + 'sku/' + latest.sku.id + '/confirm', 'POST', {}, 403)
  await branch(mg + 'sku/' + latest.sku.id, 'PUT', {stock:1,catalogOpen:true})
  const {version} = await branch(mg + 'sku/' + latest.sku.id + '/confirm', 'POST', {})
  const published = await branch(mg + 'versions/' + version.id + '/publish', 'POST', {channels:['site','taobao','jd','pdd','douyin']})
  assert(published.release)
  assert.deepEqual(published.tasks.map(task => task.status), ['site_success','missing_credentials','missing_credentials','missing_credentials','missing_credentials'])
  const duplicate = await branch(mg + 'versions/' + version.id + '/publish', 'POST', {channels:['site','taobao']})
  assert.equal(duplicate.release.id, published.release.id)
  assert.equal(duplicate.tasks[1].id, published.tasks[1].id)
  assert.equal(duplicate.tasks[1].attempts, 1)
  const retried = await branch(mg + 'versions/' + version.id + '/publish', 'POST', {channels:['taobao'],retry:true})
  assert.equal(retried.tasks[0].attempts, 2)
  await branch(mg + 'sku/' + latest.sku.id, 'PUT', {name:'测试金属 V2'})
  const {version:second} = await branch(mg + 'sku/' + latest.sku.id + '/confirm', 'POST', {})
  const v2 = (await branch(mg + 'versions/' + second.id + '/publish', 'POST', {channels:['site']})).release
  assert.notEqual(v2.id, published.release.id)
  assert.notEqual((await guest(pub + 'releases/' + v2.id)).product.name, (await guest(pub + 'releases/' + published.release.id)).product.name)
  await branch(mg + 'releases/' + published.release.id, 'DELETE')
  await guest(pub + 'releases/' + published.release.id, 'GET', null, 410)

  const file = new FormData()
  file.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRdcAAAAASUVORK5CYII=', 'base64')], {type:'image/png'}), '门店原图.png')
  const media = await branch(mg + 'uploads', 'POST', file, 201)
  await unknown(media.url, 'GET', null, 401)
  await root(media.url, 'GET', null, 403)
  await branch(media.url)
  const {sku: privateSku} = await branch(mg + 'sku', 'POST', {storeId:'branch',sku:'PRIVATE-A',name:'发布素材测试',price:125,stock:1,cover:media.url}, 201)
  const {version: privateVersion} = await branch(mg + 'sku/' + privateSku.id + '/confirm', 'POST', {})
  const hosted = (await branch(mg + 'versions/' + privateVersion.id + '/publish', 'POST', {channels:['site']})).release
  const publishedMedia = (await unknown(pub + 'releases/' + hosted.id)).product.cover
  await unknown(publishedMedia)
  assert.equal((await root(mg + 'workspace?storeId=main')).draft, null)
  const draft = {projects:[{id:'temp',name:'保存演示'}]}
  await root(mg + 'workspace', 'PUT', {storeId:'main', draft})
  assert.deepEqual((await root(mg + 'workspace?storeId=main')).draft,draft)
  assert.equal((await branch(mg + 'workspace?storeId=branch')).draft, null)
  console.log('通过 门店隔离、选品、确认权限、独立站版本、渠道状态及私有素材')

  const {code} = await guest(pub + 'shares', 'POST', {releaseId:'sun-v1'}, 201)
  assert.equal((await guest(pub + 'visit','POST',{releaseId:'sun-v1',shareCode:code})).rewarded,false)
  assert.equal((await privateGuest(pub + 'visit','POST',{releaseId:'sun-branch-v1',shareCode:code})).rewarded,false)
  const firstVisit = await privateGuest(pub + 'visit','POST',{releaseId:'sun-v1',shareCode:code,referralCode:'demo-main'})
  assert.equal(firstVisit.rewarded,true)
  assert.equal(firstVisit.attributed,true)
  assert.equal((await privateGuest(pub + 'visit','POST',{releaseId:'sun-v1',shareCode:code,referralCode:'demo-main'})).rewarded,false)
  await root(mg + 'promoters/demo-main','PUT',{active:false})
  const fresh = client()
  assert.equal((await fresh(pub + 'visit','POST',{releaseId:'sun-v1',referralCode:'demo-main'})).attributed,false)
  const growth = await root(mg + 'growth?storeId=main')
  assert.equal(growth.promoters[0].invites,1)
  assert.equal(growth.rewards.length,1)
  await guest(pub + 'shares/' + code,'DELETE')
  await privateGuest(pub + 'shares/' + code,'GET',null,410)
  console.log('通过 单层归因、奖励去重、跨门店隔离、停用和撤回')

  const shipping = {name:'示例顾客',phone:'13800138000',address:'上海市示例地址 100 号'}
  const checkout = (customer, requestId, releaseId = v2.id) => customer(pub + 'orders','POST',{requestId,shipping,items:[{releaseId,quantity:1}]},null)
  await privateGuest(pub + 'session')
  await fresh(pub + 'session')
  const concurrent = await Promise.all([checkout(privateGuest,'single-unit'), checkout(fresh,'single-unit')])
  assert.deepEqual(concurrent.map(result => result.status).sort(), [201,409])
  const winningIndex = concurrent.findIndex(result=>result.status===201)
  const winner = winningIndex === 0 ? privateGuest : fresh
  const order = concurrent[winningIndex].payload.order
  assert.equal((await checkout(winner,'single-unit')).payload.order.id,order.id)
  assert.equal((await winner(pub + 'orders/' + order.id + '/pay','POST',{outcome:'failure'})).order.paymentStatus,'failed')
  const event = {id:'acceptance-payment-event',orderId:order.id,amount:Math.round(order.total*100),result:'success',timestamp:Date.now()}
  const signature = event => createHmac('sha256', secret).update(JSON.stringify([event.id,event.orderId,event.amount,event.result,event.timestamp])).digest('hex')
  const wrong = {...event,amount:event.amount-1}
  await unknown('/api/payment/callback','POST',event,401,{'x-payment-signature':'invalid'})
  await unknown('/api/payment/callback','POST',wrong,400,{'x-payment-signature':signature(wrong)})
  assert.equal((await unknown('/api/payment/callback','POST',event,200,{'x-payment-signature':signature(event)})).paymentStatus,'paid')
  assert.equal((await unknown('/api/payment/callback','POST',event,200,{'x-payment-signature':signature(event)})).paymentStatus,'paid')
  await unknown(pub + 'orders/' + order.id,'GET',null,404)
  assert.equal((await winner(pub + 'releases/' + v2.id)).product.stock,0)
  assert.equal((await winner(pub + 'orders/' + order.id + '/pay','POST',{outcome:'success'})).order.status,'paid')
  const attributed = (await checkout(privateGuest,'attributed','sun-v1')).payload.order
  assert.equal(attributed.referralCode,'demo-main')
  await privateGuest(pub + 'orders/' + attributed.id + '/pay','POST',{outcome:'success'})
  assert.equal((await root(mg + 'growth?storeId=main')).promoters[0].orders,1)
  const held = (await checkout(fresh,'expiry','sun-branch-v1')).payload.order
  const heldStock = (await fresh(pub + 'releases/sun-branch-v1')).product.stock
  await sleep(3300)
  assert.equal((await fresh(pub + 'orders/' + held.id)).order.status,'expired')
  assert.equal((await fresh(pub + 'releases/sun-branch-v1')).product.stock,heldStock+1)
  const cancel = (await checkout(fresh,'cancel','sun-branch-v1')).payload.order
  assert.equal((await fresh(pub + 'orders/' + cancel.id + '/cancel','POST',{})).order.status,'cancelled')
  console.log('通过 并发锁库存、订单幂等、付款失败重试、签名金额、重复回调、超时及取消')

  await fresh(pub + 'orders','POST',{requestId:'invalid-quantity',shipping,items:[{releaseId:'sun-v1',quantity:0}]},400)
  await fresh(pub + 'orders','POST',{requestId:'cross-store',shipping,items:[{releaseId:'sun-v1',quantity:1},{releaseId:'sun-branch-v1',quantity:1}]},400)
  await fresh(pub + 'orders','POST',{requestId:'cancel',shipping:{...shipping,address:'不同的收件地址'},items:[{releaseId:'sun-branch-v1',quantity:1}]},409)
  const serverPrice = (await fresh(pub + 'orders','POST',{requestId:'server-price',shipping,items:[{releaseId:'sun-v1',quantity:1,price:0.01}]},201)).order
  assert.equal(serverPrice.total,sun.price)
  await fresh(pub + 'orders/' + serverPrice.id + '/cancel','POST',{})
  await root(mg + 'campaigns','POST',{storeId:'main',name:'错误上限',trigger:'visit',kind:'points',amount:1,perOwner:3,total:2,hours:72,active:true},400)
  await root(mg + 'campaigns','POST',{storeId:'main',name:'验收奖励上限',trigger:'visit',kind:'coupon',amount:1,perOwner:1,total:1,hours:72,active:true},201)
  const sharer=client(), visitorOne=client(), visitorTwo=client()
  const limitedShare=await sharer(pub + 'shares','POST',{releaseId:'sun-v1'},201)
  assert.equal((await visitorOne(pub + 'visit','POST',{releaseId:'sun-v1',shareCode:limitedShare.code})).rewarded,true)
  assert.equal((await visitorTwo(pub + 'visit','POST',{releaseId:'sun-v1',shareCode:limitedShare.code})).rewarded,false)
  await root(mg + 'promoters','POST',{storeId:'main',name:'无效归因时间',hours:0},400)
  const createdPromoter=await root(mg + 'promoters','POST',{storeId:'main',name:'新建验收推广员',hours:48},201)
  assert.equal(createdPromoter.promoter.hours,48)
  const invalidImage=new FormData()
  invalidImage.append('file',new Blob(['plain text'],{type:'image/png'}),'wrong.png')
  await root(mg + 'uploads','POST',invalidImage,415)
  console.log('通过 数量与跨店订单反例、重复请求冲突、服务端定价、奖励上限、推广员输入和上传内容校验')
} finally {
  processApi.kill()
  if (processApi.exitCode === null) await once(processApi, 'exit')
  rmSync(data, { recursive:true, force:true, maxRetries:3 })
}
