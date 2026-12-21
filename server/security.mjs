import { createHmac, timingSafeEqual } from 'node:crypto'
import { customerCookieKey, demo, get, run, token, fail, tx } from './db.mjs'

const operatorAccounts = [
  { id: 'admin-main', label: '总店管理员', role: 'admin', storeId: 'main' },
  { id: 'admin-branch', label: '城南店管理员', role: 'admin', storeId: 'branch' },
  { id: 'staff-branch', label: '城南店门店人员', role: 'staff', storeId: 'branch' },
  { id: 'promoter-main', label: '总店推广员', role: 'promoter', storeId: 'main' },
  { id: 'guest', label: '顾客', role: 'guest', storeId: null },
]
function environmentList(key) {
  if (!process.env[key]) return []
  const values = JSON.parse(process.env[key])
  if (!Array.isArray(values)) throw new Error(key + ' 必须为 JSON 数组')
  return values
}

const safeId = /^[a-z0-9][a-z0-9-]{0,63}$/
const envKey = /^[A-Z][A-Z0-9_]{0,120}$/
if (!demo) tx(() => {
  run('INSERT OR IGNORE INTO store VALUES(?,?,?)', 'main', '戴么眼镜 · 总店', null)
  for (const store of environmentList('STORES_JSON')) {
    if (!safeId.test(store?.id) || typeof store.name !== 'string' || !store.name.trim()
      || (store.parent && !get('SELECT id FROM store WHERE id=?', store.parent)) || store.id === store.parent) {
      throw new Error('STORES_JSON 门店 ID、名称或上级门店无效')
    }
    run('INSERT INTO store(id,name,parent) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,parent=excluded.parent',
      store.id, store.name.trim().slice(0, 100), store.parent || null)
  }
})

const productionAccounts = new Map([['admin-main',{...operatorAccounts[0], passwordEnv:'ADMIN_PASSWORD'}]])
if (!demo) {
  for (const account of environmentList('OPERATOR_ACCOUNTS_JSON')) {
    if (!safeId.test(account?.id) || !['admin','staff','promoter'].includes(account.role)
      || !get('SELECT id FROM store WHERE id=?', account.storeId)
      || typeof account.label !== 'string' || !account.label.trim() || !envKey.test(account.passwordEnv)) {
      throw new Error('OPERATOR_ACCOUNTS_JSON 账号、角色或密码环境变量名称无效')
    }
    productionAccounts.set(account.id, { ...account, label:account.label.trim().slice(0,100) })
  }
}
const secrets = demo ? null : productionAccounts
const accounts = demo ? operatorAccounts : [...productionAccounts.values()].map(({passwordEnv, ...actor}) => actor)

export function promoterAccounts(storeId) {
  return accounts.filter(account => account.storeId === storeId && account.role === 'promoter')
}
const operatorCookie = 'daimo_operator'
const customerCookie = 'daimo_customer'
const day = 86_400_000

function cookieValue(req, key) {
  const cookie = (req.headers.cookie || '').split(';').find(item => item.trim().startsWith(key + '='))
  return cookie?.trim().slice(key.length + 1) || ''
}

export function verifySecret(expected, given) {
  if (typeof given !== 'string' || !expected) return false
  const left = Buffer.from(expected)
  const right = Buffer.from(given)
  return left.length === right.length && timingSafeEqual(left, right)
}

function setCookie(req, res, name, value, maxAge) {
  res.cookie(name, value, { secure: req.secure, httpOnly: true, sameSite: 'lax', maxAge, path: '/' })
}

export function siteBase(req) {
  return (process.env.PUBLIC_BASE_URL || (req.protocol + '://' + req.get('host'))).replace(/\/+$/, '')
}

export function protectOrigin(req, _res, next) {
  // Mutations from clients with an Origin must use the application's own origin.
  const origin = req.get('origin')
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) && origin) {
    const local = req.protocol + '://' + req.get('host')
    if (origin !== local && origin !== process.env.PUBLIC_BASE_URL?.replace(/\/+$/, '')) {
      return next(Object.assign(new Error('请求来源与当前站点不符'), { status: 403 }))
    }
  }
  next()
}

export function setOperator(req, res, actor) {
  const sid = token()
  run('INSERT INTO auth_session VALUES(?,?,?)', sid, actor.id, Date.now() + day)
  setCookie(req, res, operatorCookie, sid, day)
  return actor
}

export function getOperator(req) {
  const session = get('SELECT actor FROM auth_session WHERE id=? AND expiry>?', cookieValue(req, operatorCookie), Date.now())
  return accounts.find(row => row.id === session?.actor) || null
}

export function login(req, res) {
  const actor = accounts.find(row => row.id === req.body?.id)
  if (!actor || (!demo && !verifySecret(process.env[secrets.get(actor.id).passwordEnv], req.body?.password))) fail(401, '账号或密码无效')
  return setOperator(req, res, actor)
}

export function shareAccess(req, res) {
  const configured = process.env.PROJECT_SHARE_TOKEN
  const account = process.env.PROJECT_SHARE_ACCOUNT
  const actor = accounts.find(row => row.id === account)
  if (demo || !configured || !actor || !['admin','staff'].includes(actor.role)) fail(404, '项目分享入口未启用')
  if (!verifySecret(configured, req.body?.token)) fail(401, '项目分享链接已失效，请联系项目所有者')
  return setOperator(req, res, actor)
}

export function logout(req, res) {
  run('DELETE FROM auth_session WHERE id=?', cookieValue(req, operatorCookie))
  res.clearCookie(operatorCookie, {path:'/'})
}

export function context(req, res) {
  let actor = getOperator(req)
  if (!actor && demo) actor = setOperator(req, res, accounts[0])
  const stores = actor?.storeId ? getStores(actor) : []
  return { actor, stores, accounts: demo ? accounts : [], actors: demo ? accounts : [], demo }
}

function getStores(actor) {
  const owned = get('SELECT id,name,parent FROM store WHERE id=?', actor.storeId)
  return owned ? [owned] : []
}

export function requireOperator(req, storeId, roles = ['admin', 'staff']) {
  const actor = getOperator(req)
  if (!actor) fail(401, '请先登录门店')
  if (!roles.includes(actor.role)) fail(403, '当前角色没有该操作权限')
  if (storeId && actor.storeId !== storeId) fail(403, '当前账号无法访问该门店数据')
  return actor
}

export function getCustomer(req, res) {
  const sign = sid => createHmac('sha256', customerCookieKey).update(sid).digest('base64url')
  const [prior, mac] = cookieValue(req, customerCookie).split('.')
  if (/^[a-zA-Z0-9_-]{24}$/.test(prior) && verifySecret(sign(prior), mac)) return prior
  const sid = token()
  setCookie(req, res, customerCookie, sid + '.' + sign(sid), 30 * day)
  return sid
}

