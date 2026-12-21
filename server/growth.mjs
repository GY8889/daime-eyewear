import { all, get, run, fail, now, tx, id, token, demo } from './db.mjs'
import { label, releaseFor, storeFor, whole } from './products.mjs'
import { promoterAccounts, siteBase } from './security.mjs'

const hour = 3_600_000
const triggers = ['visit', 'paid_order']
const kinds = ['points', 'coupon']
const jpegPattern = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/

export function newPromoter(store, body) {
  const name = label(body.name)
  if (!name) fail(400, '请输入推广员姓名')
  const hours = whole(body.hours ?? 72, '归因时间', 1, 720)
  const code = token()
  const linkActor = body.actor ? promoterAccounts(store).find(account => account.id === body.actor) : null
  if (body.actor && !linkActor) fail(400, '推广员账号不属于该门店')
  if (linkActor && get('SELECT code FROM promoter WHERE store=? AND actor=?', store, linkActor.id)) fail(409, '该账号已关联推广员')
  run('INSERT INTO promoter VALUES(?,?,?,?,?,?,?)', code, store, name, 1, hours, linkActor?.id || null, now())
  return get('SELECT * FROM promoter WHERE code=?', code)
}

export function promoterFor(code) {
  const promoter = get('SELECT * FROM promoter WHERE code=?', code)
  if (!promoter) fail(404, '推广员不存在')
  return promoter
}

export function setPromoter(promoter, body) {
  const hours = body.hours == null ? promoter.hours : whole(body.hours, '归因时间', 1, 720)
  const active = typeof body.active === 'boolean' ? Number(body.active) : promoter.active
  run('UPDATE promoter SET active=?,hours=? WHERE code=?', active, hours, promoter.code)
  return promoterFor(promoter.code)
}

export function promoterLink(req, promoter) {
  const url = siteBase(req) + '/shop/' + promoter.store + '?ref=' + promoter.code
  return {
    ...promoter, url, qrUrl: '/api/manage/promoters/' + promoter.code + '/qr.png',
    invites: get('SELECT COUNT(*) AS n FROM invite_history WHERE code=?', promoter.code).n,
    orders: get("SELECT COUNT(*) AS n FROM orders WHERE referral_code=? AND status='paid'", promoter.code).n,
  }
}

export function growthOverview(req, actor) {
  const store = actor.storeId
  const rows = actor.role === 'promoter'
    ? all('SELECT * FROM promoter WHERE store=? AND actor=? ORDER BY created DESC', store, actor.id)
    : all('SELECT * FROM promoter WHERE store=? ORDER BY created DESC', store)
  const promoters = rows.map(row => promoterLink(req, row))
  const campaigns = actor.role === 'promoter' ? [] : all('SELECT * FROM campaign WHERE store=? ORDER BY created DESC', store)
  const rewards = actor.role === 'promoter' ? [] : all('SELECT r.*,c.name AS campaign FROM reward r JOIN campaign c ON c.id=r.campaign_id WHERE c.store=? ORDER BY r.happened DESC LIMIT 100', store)
  const events = actor.role === 'promoter' ? [] : all('SELECT e.code,e.event,e.happened FROM share_event e JOIN share sh ON sh.code=e.code JOIN release r ON r.id=sh.release_id JOIN version v ON v.id=r.version_id JOIN sku s ON s.id=v.sku_id WHERE s.store=? ORDER BY e.happened DESC LIMIT 100', store)
  const invites = rows.flatMap(row => all('SELECT code,happened,expiry FROM invite_history WHERE code=? ORDER BY happened DESC LIMIT 100', row.code))
  const orders = rows.flatMap(row => all("SELECT id,referral_code,total,status,created FROM orders WHERE referral_code=? AND status='paid' ORDER BY created DESC LIMIT 100", row.code))
  const eligibleAccounts = actor.role === 'admin' ? promoterAccounts(store).filter(account => !rows.some(row => row.actor === account.id)) : []
  return { promoters, campaigns, rewards, events, invites, orders, eligibleAccounts }
}

export function setCampaign(store, body, existing) {
  const name = label(body.name)
  const trigger = body.trigger
  const kind = body.kind
  const amount = whole(body.amount, '每次奖励', 1, 100000)
  const perOwner = whole(body.perOwner ?? body.per_owner, '每人上限', 1, 100000)
  const total = whole(body.total, '活动上限', 1, 1000000)
  const hours = whole(body.hours ?? 72, '归因时间', 1, 720)
  if (!name || !triggers.includes(trigger) || !kinds.includes(kind)) fail(400, '请输入活动名称、触发及奖励类型')
  if (perOwner > total) fail(400, '每人上限不能超过活动上限')
  const active = body.active !== false ? 1 : 0
  const campaignId = existing?.id || id('campaign')
  tx(() => {
    if (active) run('UPDATE campaign SET active=0 WHERE store=? AND id!=?', store, campaignId)
    if (existing) {
      run('UPDATE campaign SET name=?,active=?,trigger=?,kind=?,amount=?,per_owner=?,total=?,hours=? WHERE id=?', name, active, trigger, kind, amount, perOwner, total, hours, campaignId)
      return
    }
    run('INSERT INTO campaign VALUES(?,?,?,?,?,?,?,?,?,?,?)', campaignId, store, name, active, trigger, kind, amount, perOwner, total, hours, now())
  })
  return get('SELECT * FROM campaign WHERE id=?', campaignId)
}

export function shareFor(code, requireActive = true) {
  const share = get('SELECT * FROM share WHERE code=?', code)
  if (!share) fail(404, '分享链接不存在')
  if (requireActive && !share.active) fail(410, '分享已撤回')
  return share
}

export function shareImage(share) {
  if (!share.image) fail(404, '此分享未包含公开图片')
  releaseFor(share.release_id)
  return Buffer.from(share.image, 'base64')
}

export function createShare(req, owner, body) {
  const release = releaseFor(body.releaseId)
  const code = token()
  let image = null
  if (body.image) {
    if (body.consent !== true) fail(400, '公开发布模卡前需要确认图像使用权限')
    const match = typeof body.image === 'string' && body.image.match(jpegPattern)
    if (!match || match[1].length > 2_000_000) fail(400, '模卡 JPEG 大小不得超过 1.5 MB')
    const bytes = Buffer.from(match[1], 'base64')
    if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) fail(400, '模卡图片格式无效')
    image = match[1]
  }
  const campaign = get('SELECT id FROM campaign WHERE store=? AND active=1 ORDER BY created DESC LIMIT 1', release.store)
  run('INSERT INTO share VALUES(?,?,?,?,?,?,?)', code, owner, release.id, campaign?.id || null, 1, image, now())
  return { code, url: siteBase(req) + '/p/' + release.id + '?share=' + code }
}

export function shareClientEvent(share, owner, event) {
  if (share.owner !== owner) fail(403, '只有分享者可以记录该分享的操作')
  if (!['system_completed', 'saved', 'platform_returned'].includes(event)) fail(400, '分享操作无效')
  const state = event === 'platform_returned' ? 'platform_client_reported' : event
  run('INSERT OR IGNORE INTO share_event VALUES(?,?,?,?)', share.code, owner, state, now())
  return { event: state }
}

function award(share, trigger, eventKey) {
  if (!share.campaign_id || !share.active) return false
  const campaign = get('SELECT * FROM campaign WHERE id=? AND active=1 AND trigger=?', share.campaign_id, trigger)
  if (!campaign) return false
  const awarded = get('SELECT COUNT(*) AS total, SUM(CASE WHEN owner=? THEN 1 ELSE 0 END) AS personal FROM reward WHERE campaign_id=?', share.owner, campaign.id)
  if (awarded.total >= campaign.total || Number(awarded.personal) >= campaign.per_owner) return false
  const result = run('INSERT OR IGNORE INTO reward VALUES(?,?,?,?,?,?,?,?,?,?)',
    id('reward'), campaign.id, share.code, share.owner, eventKey, trigger, campaign.kind, campaign.amount, demo ? 'test_credited' : 'recorded', now())
  return Boolean(result.changes)
}

export function visit(sid, body, operator) {
  const release = body.releaseId ? releaseFor(body.releaseId) : null
  const storeId = release?.store || storeFor(body.storeId).id
  return tx(() => {
    let attributed = false
    let rewarded = false
    if (body.referralCode) {
      const candidate = get('SELECT * FROM promoter WHERE code=? AND store=? AND active=1', body.referralCode, storeId)
      if (candidate && (!operator || !candidate.actor || candidate.actor !== operator.id)) {
        const previous = get('SELECT * FROM invite WHERE sid=? AND store=?', sid, storeId)
        if (previous && previous.expiry <= Date.now()) run('DELETE FROM invite WHERE sid=? AND store=?', sid, storeId)
        const saved = run('INSERT OR IGNORE INTO invite VALUES(?,?,?,?,?)', sid, storeId, candidate.code, now(), Date.now() + candidate.hours * hour)
        if (saved.changes) run('INSERT OR IGNORE INTO invite_history SELECT sid,store,code,happened,expiry FROM invite WHERE sid=? AND store=?', sid, storeId)
        attributed = get('SELECT code FROM invite WHERE sid=? AND store=?', sid, storeId)?.code === candidate.code
      }
    }
    const share = body.shareCode && get('SELECT * FROM share WHERE code=? AND active=1', body.shareCode)
    if (share && release?.id === share.release_id && share.owner !== sid) {
      const campaign = share.campaign_id && get('SELECT * FROM campaign WHERE id=? AND store=? AND active=1', share.campaign_id, storeId)
      if (campaign) {
        const stamp = Date.now()
        if (Date.parse(share.created) + campaign.hours * hour < stamp) return { attributed, rewarded }
        run('DELETE FROM share_touch WHERE sid=? AND store=? AND expiry<=?', sid, storeId, stamp)
        run('INSERT OR IGNORE INTO share_touch VALUES(?,?,?,?)', sid, storeId, share.code, stamp + campaign.hours * hour)
        if (get('SELECT code FROM share_touch WHERE sid=? AND store=?', sid, storeId)?.code === share.code) {
          const event = run('INSERT OR IGNORE INTO share_event VALUES(?,?,?,?)', share.code, sid, 'verified_visit', now())
          if (event.changes) rewarded = award(share, 'visit', 'visit:' + sid)
        }
      }
    }
    return { attributed, rewarded }
  })
}

export function awardOrder(order) {
  if (!order.share_code) return false
  const share = get('SELECT * FROM share WHERE code=?', order.share_code)
  if (!share || share.owner === order.sid) return false
  return award(share, 'paid_order', 'order:' + order.id)
}

export function orderAttribution(sid, storeId) {
  const invite = get('SELECT code FROM invite WHERE sid=? AND store=? AND expiry>?', sid, storeId, Date.now())
  const touch = get('SELECT st.code FROM share_touch st JOIN share sh ON sh.code=st.code WHERE st.sid=? AND st.store=? AND st.expiry>? AND sh.active=1', sid, storeId, Date.now())
  return { referral: invite?.code || null, share: touch?.code || null }
}

