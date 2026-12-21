import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { assets,data,fail,get,id,now,root,run } from './db.mjs';
import { requireOperator } from './security.mjs';

const convert = promisify(execFile);
let active = 0;

export default function registerStepPreview(app) {
  app.get('/api/manage/converters',(req,res)=>{
    requireOperator(req);
    res.json({step:process.env.STEP_CONVERTER === '1'});
  });
  app.post('/api/manage/step-preview',async(req,res)=>{
    const actor = requireOperator(req,req.body?.storeId);
    if (process.env.STEP_CONVERTER !== '1') fail(503,'STEP 转换器待启用，可上传配套 GLB。');
    const source = get('SELECT * FROM asset WHERE id=?',String(req.body?.assetId || ''));
    if (!source || source.store!==actor.storeId) fail(404,'当前门店没有该工程原件。');
    if (!/\.st(?:e)?p$/i.test(source.name)) fail(415,'当前转换器支持 STEP 文件。');
    if (active >= 2) fail(429,'转换任务正在执行，请稍后重试。');
    active++;
    let temporary;
    const outputId = id('asset');
    const finalFile = path.join(assets,outputId);
    let committed = false;
    try {
      temporary = await fs.mkdtemp(path.join(data,'step-'));
      const input = path.join(temporary,'original.step');
      const output = path.join(temporary,'preview.glb');
      await fs.copyFile(path.join(assets,source.id),input);
      const {stdout} = await convert(process.env.STEP_PYTHON || process.env.PHOTO_AI_PYTHON || 'python',
        ['-X','utf8',path.join(root,'scripts','step_preview.py'),input,output],
        {timeout:90000,maxBuffer:1024*1024,windowsHide:true});
      const stat = await fs.stat(output);
      if (stat.size < 20 || stat.size > 80*1024*1024) fail(422,'生成的模型体积超出范围。');
      const info = JSON.parse(stdout.trim().split(/\r?\n/).pop());
      await fs.rename(output,finalFile);
      const name = source.name.replace(/\.[^.]+$/,'')+'-preview.glb';
      run('INSERT INTO asset VALUES(?,?,?,?,?,?,?)',outputId,actor.storeId,actor.id,name,'model/gltf-binary',stat.size,now());
      committed = true;
      res.status(201).json({url:'/api/assets/'+outputId,name,size:stat.size,info});
    } catch (error) {
      if (error.status) throw error;
      if (String(error.stderr).includes('ModuleNotFoundError') || error.code==='ENOENT') fail(503,'STEP 依赖不可用，请检查 Python、OCP 与 trimesh。');
      fail(422,'STEP 转换未完成，可重试或补交 GLB。');
    } finally {
      active--;
      if (temporary) await fs.rm(temporary,{recursive:true,force:true}).catch(()=>{});
      if (!committed) await fs.rm(finalFile,{force:true}).catch(()=>{});
    }
  });
}
