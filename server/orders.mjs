import { createHash, createHmac, randomBytes } from 'node:crypto'
import { all, get, run, fail, now, tx, id, expireOrders, paymentMode } from './db.mjs'
import { label, releaseFor, skuFor, available, whole } from './products.mjs'
import { awardOrder, orderAttribution } from './growth.mjs'
import { verifySecret } from './security.mjs'

const holdMs = Math.max(1000, Number(process.env.ORDER_HOLD_MS) || 15 * 60_000)
const callbackKey = process.env.PAYMENT_CALLBACK_SECRET || (paymentMode === 'test' ? randomBytes(32).toString('hex') : null)

export function showOrder(row, includeShipping = false) {
  const items = all('SELECT * FROM order_item WHERE order_id=? ORDER BY rowid', row.id).map(item => ({
    skuId: item.sku_id, releaseId: item.release_id, name: item.name, color: item.color, price: item.price / 100, quantity: item.quantity,
  }))
  return {
    id: row.id, storeId: row.store, status: row.status, total: row.total / 100, items, createdAt: row.created,
    expiresAt: new Date(row.expiry).toISOString(), paymentMode, paymentStatus: row.payment_status,
    referralCode: row.referral_code, paymentReference: row.payment_ref,
    ...(includeShipping ? { shipping: JSON.parse(row.shipping), shareCode: row.share_code } : {}),
  }
}

export function orderFor(orderId, sid) {
  expireOrders()
  const row = get('SELECT * FROM orders WHERE id=?', orderId)
  if (!row || (sid && row.sid !== sid)) fail(404, '订单不存在')
  return row
}

export function newOrder(sid, body) {
  const requestId = label(body.requestId, 120)
  if (!requestId || !Array.isArray(body.items) || !body.items.length || body.items.length > 20) fail(400, '请选择商品后提交订单')
  const shipping = {
    name: label(body.shipping?.name, 80),
    phone: label(body.shipping?.phone, 30),
    address: label(body.shipping?.address, 400),
  }
  if (!shipping.name || !/^[+\d][\d -]{5,24}$/.test(shipping.phone) || shipping.address.length < 4) fail(400, '请检查收件人、电话和详细地址')
  const itemQuantity = new Map()
  for (const item of body.items) {
    const releaseId = label(item?.releaseId, 120)
    const quantity = whole(item?.quantity, '购买数量', 1, 100)
    itemQuantity.set(releaseId, quantity + (itemQuantity.get(releaseId) || 0))
    if (itemQuantity.get(releaseId) > 100) fail(400, '每款单次最多购买 100 件')
  }
  const requestHash = createHash('sha256').update(JSON.stringify([[...itemQuantity].sort(), shipping])).digest('hex')
  return tx(() => {
    expireOrders()
    const previous = get('SELECT * FROM orders WHERE sid=? AND request_id=?', sid, requestId)
    if (previous) {
      if (previous.request_hash !== requestHash) fail(409, '同一提交编号对应不同的商品或收件信息')
      return showOrder(previous, true)
    }
    let store = null
    let total = 0
    const itemRows = []
    const demand = new Map()
    for (const [releaseId, quantity] of itemQuantity) {
      const release = releaseFor(releaseId)
      if (store && release.store !== store) fail(400, '不同门店的商品须分别下单')
      store = release.store
      const snapshot = JSON.parse(release.snapshot)
      const price = Math.round(snapshot.price * 100)
      if (!Number.isSafeInteger(price) || price <= 0) fail(409, '当前商品售价无效')
      demand.set(release.sku_id, quantity + (demand.get(release.sku_id) || 0))
      if (demand.get(release.sku_id) > available(skuFor(release.sku_id))) fail(409, snapshot.name + ' 库存不足')
      total += price * quantity
      itemRows.push({ release, snapshot, price, quantity })
    }
    const orderId = id('order')
    const { referral, share } = orderAttribution(sid, store)
    run('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      orderId, sid, store, requestId, requestHash, total, 'pending', JSON.stringify(shipping), Date.now() + holdMs,
      now(), paymentMode === 'unconfigured' ? 'awaiting_merchant' : 'pending', null, referral, share)
    for (const { release, snapshot, price, quantity } of itemRows) {
      run('INSERT INTO order_item VALUES(?,?,?,?,?,?,?)', orderId, release.sku_id, release.id, snapshot.name, snapshot.color || '', price, quantity)
    }
    return showOrder(get('SELECT * FROM orders WHERE id=?', orderId), true)
  })
}

function signed(event) {
  if (!callbackKey) fail(503, '支付回调密钥未配置')
  const { id: eventId, orderId, amount, result, timestamp } = event
  return createHmac('sha256', callbackKey).update(JSON.stringify([eventId, orderId, amount, result, timestamp])).digest('hex')
}

export function settle(event, signature) {
  if (!event || typeof event.id !== 'string' || !event.id || event.id.length > 180 || typeof event.orderId !== 'string'
    || !Number.isSafeInteger(event.amount) || !['success', 'failure'].includes(event.result)
    || !Number.isSafeInteger(event.timestamp) || Math.abs(Date.now() - event.timestamp) > 5 * 60_000) fail(400, '支付回调数据无效')
  if (!verifySecret(signed(event), signature)) fail(401, '支付签名无效')
  return tx(() => {
    const order = orderFor(event.orderId)
    if (event.amount !== order.total) fail(400, '支付金额与订单金额不一致')
    const previous = get('SELECT * FROM payment_event WHERE id=?', event.id)
    if (previous) {
      if (previous.order_id !== order.id || previous.amount !== event.amount || previous.result !== event.result) fail(409, '回调编号已用于其他数据')
      return showOrder(order)
    }
    if (order.status === 'paid') return showOrder(order)
    if (order.status !== 'pending') fail(409, '订单已过期或取消，请重新下单')
    run('INSERT INTO payment_event VALUES(?,?,?,?,?)', event.id, order.id, event.amount, event.result, now())
    if (event.result === 'failure') {
      run("UPDATE orders SET payment_status='failed' WHERE id=?", order.id)
      return showOrder(get('SELECT * FROM orders WHERE id=?', order.id))
    }
    for (const row of all('SELECT sku_id,SUM(quantity) AS quantity FROM order_item WHERE order_id=? GROUP BY sku_id', order.id)) {
      const change = run('UPDATE sku SET stock=stock-? WHERE id=? AND stock>=?', row.quantity, row.sku_id, row.quantity)
      if (!change.changes) fail(409, '库存发生变化，订单需人工复核')
    }
    run("UPDATE orders SET status='paid',payment_status='paid',payment_ref=? WHERE id=?", event.id, order.id)
    awardOrder(order)
    return showOrder(get('SELECT * FROM orders WHERE id=?', order.id))
  })
}

export async function startPayment(orderId, sid, body) {
  const order = orderFor(orderId, sid)
  if (order.status === 'paid') return showOrder(order)
  if (order.status !== 'pending') fail(409, '订单已失效，请重新下单')
  if (paymentMode === 'test') {
    const result = body?.outcome || 'success'
    if (!['success', 'failure'].includes(result)) fail(400, '测试支付结果无效')
    const event = { id: id('test-pay'), orderId, amount: order.total, result, timestamp: Date.now() }
    return settle(event, signed(event))
  }
  if (paymentMode === 'unconfigured') fail(503, '当前门店尚未开通支付')
  const gateway = process.env.PAYMENT_GATEWAY
  if (!gateway || !process.env.PAYMENT_GATEWAY_TOKEN || !callbackKey) fail(503, '支付网关或商户密钥未配置')
  try {
    const endpoint = new URL(gateway)
    if (endpoint.protocol !== 'https:') fail(503, '支付网关必须使用 HTTPS')
    const response = await fetch(endpoint, {
      method: 'POST', signal: AbortSignal.timeout(12_000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.PAYMENT_GATEWAY_TOKEN, 'idempotency-key': orderId },
      body: JSON.stringify({ orderId, amount: order.total, currency: 'CNY' }),
    })
    const result = await response.json()
    if (!response.ok || !result.paymentUrl || !String(result.paymentUrl).startsWith('https://')) fail(502, '未收到支付网关有效跳转地址')
    return { ...showOrder(order), paymentUrl: result.paymentUrl }
  } catch (error) {
    if (error.status) throw error
    fail(502, '支付网关暂不可用，请重试')
  }
}

export async function refreshPayment(orderId, sid) {
  const order = orderFor(orderId, sid)
  const gateway = process.env.PAYMENT_QUERY_GATEWAY
  if (order.status !== 'pending' || paymentMode !== 'gateway' || !gateway) return showOrder(order, true)
  if (!process.env.PAYMENT_GATEWAY_TOKEN || !callbackKey) fail(503, '支付查询网关或商户密钥未配置')
  try {
    const endpoint = new URL(gateway)
    if (endpoint.protocol !== 'https:') fail(503, '支付查询网关必须使用 HTTPS')
    const result = await fetch(endpoint, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: {'content-type':'application/json', authorization:'Bearer ' + process.env.PAYMENT_GATEWAY_TOKEN},
      body: JSON.stringify({ orderId, amount: order.total, currency: 'CNY' }),
    })
    if (!result.ok) fail(502, '暂未收到商户查询结果')
    const receipt = await result.json()
    if (receipt.status === 'pending') return showOrder(orderFor(orderId, sid), true)
    if (receipt.event?.orderId !== orderId) fail(502, '查询回执与订单不一致')
    settle(receipt.event, receipt.signature)
    return showOrder(orderFor(orderId, sid), true)
  } catch (error) {
    if (error.status) throw error
    fail(502, '支付状态查询暂不可用，请重试')
  }
}

export function cancelOrder(orderId, sid) {
  return tx(() => {
    const order = orderFor(orderId, sid)
    if (order.status === 'paid') fail(409, '已付款订单需由门店处理售后')
    if (order.status === 'pending') run("UPDATE orders SET status='cancelled',payment_status='cancelled' WHERE id=?", orderId)
    return showOrder(get('SELECT * FROM orders WHERE id=?', orderId))
  })
}

export function listOrders(storeId) {
  expireOrders()
  return all('SELECT * FROM orders WHERE store=? ORDER BY created DESC LIMIT 200', storeId).map(row => showOrder(row, true))
}

