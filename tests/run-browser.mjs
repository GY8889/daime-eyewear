import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';

const cases = process.argv.slice(2);
if (!cases.length) throw new Error('Pass browser test files from tests/.');
const directory = await mkdtemp(path.join(tmpdir(), 'daime-browser-'));
const probe = net.createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const environment = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: directory,
  DEMO_MODE: '1', PAYMENT_MODE: 'test', PUBLIC_BASE_URL: origin, BROWSER_BASE_URL: origin };
for (const key of Object.keys(environment)) if (/^CHANNEL_/.test(key)) delete environment[key];
const server = spawn(process.execPath, ['server/index.mjs'], { env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
server.stdout.on('data', value => { logs += value; });
server.stderr.on('data', value => { logs += value; });
const reports = [];
try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    try { if ((await fetch(origin + '/api/health')).ok) { ready = true; break; } } catch {}
    if (server.exitCode !== null) throw new Error('Isolated server stopped\n' + logs);
    await new Promise(resolve => setTimeout(resolve, 125));
  }
  if (!ready) throw new Error('Isolated server startup timeout\n' + logs);
  for (const file of cases) {
    if (!/^[a-z0-9-]+\.mjs$/.test(file)) throw new Error('Use a test filename from tests/.');
    const test = spawn(process.execPath, ['tests/' + file], { env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    test.stdout.on('data', value => { output += value; process.stdout.write(value); });
    test.stderr.on('data', value => { output += value; process.stderr.write(value); });
    const [code] = await once(test, 'exit');
    reports.push({ file, status: code === 0 ? 'pass' : 'fail', output });
    if (code !== 0) throw new Error(file + ' failed');
  }
} finally {
  let previous=[];
  try { previous=JSON.parse(await readFile('docs/browser-acceptance-result.json','utf8')).reports || []; }
  catch(error) { if(error.code!=='ENOENT') console.error('Previous browser report could not be read:',error.message); }
  const combined=new Map(previous.map(report=>[report.file,report]));
  for(const report of reports) combined.set(report.file,report);
  await writeFile('docs/browser-acceptance-result.json', JSON.stringify({ reports:[...combined.values()], environment: 'isolated local database; Chromium through Microsoft Edge', cloudBusinessDataWrites: 0 }, null, 2));
  server.kill();
  if (server.exitCode === null) await once(server, 'exit');
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
}
