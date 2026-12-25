import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import net from 'node:net';
import {productionForStore} from '../src/sku-sync.js';

const projectRoot=fileURLToPath(new URL('../',import.meta.url));
const directory=await mkdtemp(path.join(tmpdir(),'daime-store-sync-'));
const password=randomBytes(24).toString('base64url');
const socket=net.createServer();
socket.listen(0,'127.0.0.1');
await once(socket,'listening');
const port=socket.address().port;
await new Promise(resolve=>socket.close(resolve));
const origin='http://127.0.0.1:'+port;
const accounts=[
  {id:'qa-branch',label:'验收下级门店',role:'admin',storeId:'branch',passwordEnv:'QA_ROLE_PASSWORD'},
  {id:'qa-promoter',label:'验收推广员',role:'promoter',storeId:'main',passwordEnv:'QA_ROLE_PASSWORD'},
];
const server=spawn(process.execPath,['server/index.mjs'],{
  cwd:projectRoot,windowsHide:true,stdio:['ignore','pipe','pipe'],
  env:{...process.env,PORT:String(port),HOST:'127.0.0.1',PUBLIC_BASE_URL:origin,DATA_DIR:directory,
    NODE_ENV:'production',DEMO_MODE:'0',SEED_SAMPLE_DATA:'1',PAYMENT_MODE:'unconfigured',ADMIN_PASSWORD:password,
    QA_ROLE_PASSWORD:password,OPERATOR_ACCOUNTS_JSON:JSON.stringify(accounts)},
});
let output='';
server.stdout.on('data',value=>{output+=value;});
server.stderr.on('data',value=>{output+=value;});

async function request(route,body,cookie,expected=200,method=body?'POST':'GET') {
  const response=await fetch(origin+route,{method,headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const data=await response.json();
  assert.equal(response.status,expected,JSON.stringify(data));
  return {data,response};
}
async function login(id) {
  const {response}=await request('/api/manage/login',{id,password});
  return response.headers.getSetCookie().map(cookie=>cookie.split(';')[0]).join('; ');
}
try {
  let started=false;
  for(let attempt=0;attempt<80;attempt++) {
    try {if((await fetch(origin+'/api/health')).ok){started=true;break;}} catch {}
    if(server.exitCode!==null) throw new Error(output);
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert(started,'Isolated server did not start');
  const admin=await login('admin-main');
  const branch=await login('qa-branch');
  const promoter=await login('qa-promoter');
  const overlayBytes=await readFile(path.join(projectRoot,'public','samples','sun-front.webp'));
  const overlayForm=new FormData();
  overlayForm.append('file',new File([overlayBytes],'own-model-overlay.webp',{type:'image/webp'}));
  const overlayResponse=await fetch(origin+'/api/manage/uploads',{method:'POST',headers:{Origin:origin,Cookie:admin},body:overlayForm});
  assert.equal(overlayResponse.status,201);
  const overlay=await overlayResponse.json();
  const production={name:'工作台同步验收',sku:'SYNC-OWN',color:'灰色',category:'板材',cover:'/samples/sun-front.webp',model:'/samples/sun.glb',
    tryOnOverlay:overlay.url,modelMap:{scaleMmPerUnit:1,confirmedUnit:'mm'},images:[{view:'front',url:'/samples/sun-front.webp'}],
    dimensions:{a:50,b:39,dbl:19,temple:148,width:138},snapshot:{workbenchProjectId:'project-sync',lighting:'studio-v1'}};
  const body={storeId:'main',projectId:'project-sync',production};
  const created=(await request('/api/manage/workbench-sync',body,admin)).data;
  assert.equal(created.sku.price,null);
  assert.equal(created.sku.stock,0);
  assert.equal(created.sku.versions.length,0);
  const repeated=(await request('/api/manage/workbench-sync',body,admin)).data;
  assert.equal(repeated.sku.id,created.sku.id);
  const parallel=await Promise.all(Array.from({length:6},()=>request('/api/manage/workbench-sync',{...body,production:{...production,sku:'SYNC-PARALLEL'}},admin)));
  assert.equal(new Set(parallel.map(result=>result.data.sku.id)).size,1);

  await request('/api/manage/sku/'+created.sku.id,{price:528,stock:37,isNew:true,catalogOpen:true,fitMin:130,fitMax:145},admin,200,'PUT');
  const protectedSave=(await request('/api/manage/workbench-sync',{...body,skuId:created.sku.id,
    initialCommerce:{price:399,stock:12,isNew:false,catalogOpen:false},production:{...production,name:'更新的商品制作资料'}},admin)).data;
  assert.equal(protectedSave.sku.price,528);
  assert.equal(protectedSave.sku.stock,37);
  assert.equal(protectedSave.sku.catalogOpen,true);
  assert.equal(protectedSave.sku.fitMin,130);
  const explicit=(await request('/api/manage/workbench-sync',{...body,skuId:created.sku.id,commerce:{price:558}},admin)).data;
  assert.equal(explicit.sku.price,558);
  assert.equal(explicit.sku.stock,37);
  const first=(await request('/api/manage/sku/'+created.sku.id+'/confirm',{},admin)).data.version;
  const duplicate=(await request('/api/manage/sku/'+created.sku.id+'/confirm',{},admin)).data.version;
  assert.equal(first.id,duplicate.id);
  const release=(await request('/api/manage/versions/'+first.id+'/publish',{channels:['site']},admin)).data.release;
  const before=(await request('/api/public/releases/'+release.id)).data.product;
  assert(before.tryOnOverlay.startsWith('/api/public/releases/'+release.id+'/assets/'));
  assert.equal((await fetch(origin+before.tryOnOverlay)).status,200);
  assert.equal((await fetch(origin+overlay.url)).status,401);

  await request('/api/manage/workbench-sync',{...body,skuId:created.sku.id,production:{...production,name:'仅草稿更新',color:'新款色'}},admin);
  const after=(await request('/api/public/releases/'+release.id)).data.product;
  assert.equal(after.name,before.name);
  assert.equal(after.color,before.color);
  assert.equal(after.version,before.version);

  await request('/api/manage/workbench-sync',{...body,storeId:'branch'},admin,403);
  await request('/api/manage/workbench-sync',{...body,storeId:'branch',skuId:created.sku.id},branch,403);
  await request('/api/manage/workbench-sync',body,promoter,403);
  await request('/api/manage/workbench-sync',body,undefined,401);
  await request('/api/manage/workbench-sync',{storeId:'main',projectId:'invalid'},admin,400);
  const source=await readFile(path.join(projectRoot,'public','samples','sun-front.webp'));
  const form=new FormData();
  form.append('file',new File([source],'private-source.webp',{type:'image/webp'}));
  const uploaded=await fetch(origin+'/api/manage/uploads',{method:'POST',headers:{Origin:origin,Cookie:branch},body:form});
  assert.equal(uploaded.status,201);
  const foreignAsset=await uploaded.json();
  await request('/api/manage/workbench-sync',{...body,production:{...production,cover:foreignAsset.url}},admin,403);
  const list=(await request('/api/manage/sku?storeId=main',undefined,admin)).data.skus;
  assert.equal(list.filter(sku=>sku.sku==='SYNC-OWN').length,1);
  assert.equal(list.find(sku=>sku.id===created.sku.id).cover,production.cover);

  const prepared=productionForStore({id:'own',sku:'OWN',name:'自有照片',assets:[],renders:{},subjects:{}},null,[],null,null,null);
  assert.equal(prepared.cover,'');
  assert.equal(prepared.model,'');
  assert.equal(prepared.snapshot.workbenchProjectId,'own');
  const pending=productionForStore({id:'pending',sku:'PENDING',name:'待确认比例',assets:[],drawingSource:'照片',modelProvenance:{dimensionStatus:'pending'}},null,[{key:'a',nominal:50,ok:true}],null,null,null);
  assert.equal(pending.verified,false);
  console.log('Store synchronization, concurrent reuse, commercial preservation, version isolation and permissions passed.');
} finally {
  server.kill();
  if(server.exitCode===null) await once(server,'exit');
  assert.equal(path.dirname(directory),path.resolve(tmpdir()));
  assert(path.basename(directory).startsWith('daime-store-sync-'));
  await rm(directory,{recursive:true,force:true});
}
