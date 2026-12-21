import { get, all, run, fail, now, tx, id } from './db.mjs'
import { channels, releaseLinks } from './products.mjs'
import { siteBase } from './security.mjs'

const integrations = {
  taobao: { name: 'TAOBAO', fields: ['categoryId', 'brandId', 'qualificationId'] },
  jd: { name: 'JD', fields: ['categoryId', 'brandId', 'qualificationId'] },
  pdd: { name: 'PDD', fields: ['categoryId', 'goodsType', 'qualificationId'] },
  douyin: { name: 'DOUYIN', fields: ['categoryId', 'brandId', 'qualificationId'] },
}

function publicTask(task) {
  return { ...task, channelName: channels[task.channel] }
}

export function listTasks(storeId) {
  return all('SELECT t.*, s.id AS skuId, s.code AS sku, v.number AS version, r.id AS releaseId FROM task t JOIN version v ON v.id=t.version_id JOIN sku s ON s.id=v.sku_id LEFT JOIN release r ON r.version_id=v.id WHERE s.store=? ORDER BY t.updated DESC', storeId).map(publicTask)
}

function writeResult(taskId, status, detail, environment, remoteId = null) {
  run('UPDATE task SET status=?,detail=?,environment=?,remote_id=?,updated=? WHERE id=?', status, detail, environment, remoteId, now(), taskId)
  return publicTask(get('SELECT * FROM task WHERE id=?', taskId))
}

function sitePublish(req, task, version) {
  return tx(() => {
    const previous = get('SELECT * FROM release WHERE version_id=?', version.id)
    if (previous?.active === 0) {
      return writeResult(task.id, 'withdrawn', '该版本已撤回，请修改并确认新版本后发布', task.environment)
    }
    const releaseId = previous?.id || id('v')
    if (!previous) run('INSERT INTO release VALUES(?,?,?,?,?)', releaseId, version.id, 1, now(), null)
    const environment = req && siteBase(req).startsWith('https://') ? 'configured_https' : 'local'
    return writeResult(task.id, 'site_success', '独立站版本可访问', environment, releaseId)
  })
}

async function externalPublish(task, version) {
  const spec = integrations[task.channel]
  const prefix = 'CHANNEL_' + spec.name + '_'
  const scopedPrefix = 'CHANNEL_' + version.store.toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_' + spec.name + '_'
  const setting = key => process.env[scopedPrefix + key] || (version.store === 'main' ? process.env[prefix + key] : undefined)
  const gateway = setting('GATEWAY')
  const token = setting('TOKEN')
  const expected = setting('ENVIRONMENT')
  if (!gateway || !token || !['sandbox', 'production'].includes(expected)) {
    return writeResult(task.id, 'missing_credentials', '未配置平台授权网关、访问令牌或联调环境', 'unconfigured')
  }
  const fields = version.snapshot.channelFields?.[task.channel] || {}
  const missing = spec.fields.filter(key => !String(fields[key] ?? '').trim())
  if (missing.length) {
    return writeResult(task.id, 'missing_qualification', '待补商品字段或资质编号：' + missing.join('、'), expected)
  }
  try {
    const endpoint = new URL(gateway)
    if (endpoint.protocol !== 'https:') {
      return writeResult(task.id, 'failed', '平台授权网关地址要求 HTTPS', expected)
    }
    const response = await fetch(endpoint, {
      method: 'POST', signal: AbortSignal.timeout(18_000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, 'idempotency-key': task.id },
      body: JSON.stringify({
        channel: task.channel, storeId: version.store, versionId: version.id, sku: version.snapshot,
        fields, environment: expected,
      }),
    })
    const result = await response.json()
    if (response.status === 401 || response.status === 403) {
      return writeResult(task.id, 'missing_credentials', '平台拒绝当前授权或授权已过期', expected)
    }
    if (result.status === 'missing_qualification') {
      return writeResult(task.id, 'missing_qualification', '平台要求补充商品资质', expected)
    }
    if (!response.ok || result.status !== 'published' || result.environment !== expected || !result.remoteId) {
      return writeResult(task.id, 'failed', '未收到已确认的发布回执（HTTP ' + response.status + '）', expected)
    }
    return writeResult(task.id, expected === 'sandbox' ? 'sandbox_success' : 'production_success', '已收到平台发布回执', expected, String(result.remoteId).slice(0, 180))
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? '发布请求超时' : '无法读取平台发布回执'
    return writeResult(task.id, 'failed', reason, expected)
  }
}

export async function publish(req, version, chosen, retry = false) {
  if (!Array.isArray(chosen) || !chosen.length || chosen.some(channel => !Object.hasOwn(channels, channel))) fail(400, '请至少选择一个有效渠道')
  const output = []
  let release = null
  for (const channel of new Set(chosen)) {
    const { task, execute } = tx(() => {
      const previous = get('SELECT * FROM task WHERE version_id=? AND channel=?', version.id, channel)
      if (previous) {
        const successful = ['site_success', 'sandbox_success', 'production_success', 'withdrawn'].includes(previous.status)
        const inProgress = previous.status === 'running' && Date.now() - Date.parse(previous.updated) < 30_000
        if (successful || inProgress || !retry) return { task: previous, execute: false }
        run("UPDATE task SET status='running',attempts=attempts+1,updated=? WHERE id=?", now(), previous.id)
        return { task: get('SELECT * FROM task WHERE id=?', previous.id), execute: true }
      }
      const taskId = id('task')
      run('INSERT INTO task VALUES(?,?,?,?,?,?,?,?,?)', taskId, version.id, channel, 'running', '等待回执', 1, null, null, now())
      return { task: get('SELECT * FROM task WHERE id=?', taskId), execute: true }
    })
    const result = !execute ? publicTask(task) : channel === 'site' ? sitePublish(req, task, version) : await externalPublish(task, version)
    if (channel === 'site' && result.status === 'site_success') release = releaseLinks(req, result.remote_id)
    output.push(result)
  }
  return { tasks: output, release }
}

export function withdraw(row) {
  tx(() => {
    run('UPDATE release SET active=0,withdrawn=COALESCE(withdrawn,?) WHERE id=?', now(), row.id)
    run("UPDATE task SET status='withdrawn',detail='独立站发布已撤回',updated=? WHERE version_id=? AND channel='site'", now(), row.version_id)
  })
}

