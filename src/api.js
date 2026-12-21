export async function api(path, method = 'GET', data) {
  const isForm = data instanceof FormData;
  const response = await fetch('/api' + path, {
    method,
    headers: data && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? (isForm ? data : JSON.stringify(data)) : undefined,
    credentials: 'same-origin',
  });
  const content = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = typeof content.error === 'string' ? content.error : content.error?.message;
    throw new Error(reason || content.message || '操作失败（' + response.status + '）');
  }
  return content;
}
export function uploadFile(file) {
  const form = new FormData();
  form.append('file', file);
  return api('/manage/uploads', 'POST', form);
}
export function makeId() {
  return globalThis.crypto.randomUUID?.() || [...globalThis.crypto.getRandomValues(new Uint8Array(16))]
    .map(value=>value.toString(16).padStart(2,'0')).join('');
}
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
