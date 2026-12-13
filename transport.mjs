import {open, realpath, stat, mkdtemp, unlink, rmdir, access} from 'node:fs/promises'
import {openAsBlob} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash,randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'

const execute=promisify(execFile)
const MiB=1024*1024
const maxSource=2_000_000_000
const google='https://generativelanguage.googleapis.com/v1beta'
const ark='https://ark.cn-beijing.volces.com/api/v3'
const digest=s=>createHash('sha256').update(s).digest('hex')
const identity=(file,s)=>digest([file,s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join('\0'))

// Keep headroom for Base64, protocol fields and the previous turns.
export function limits(route){
  if(route.base===google&&route.format==='gemini')return {inline:14*MiB,cloud:'Gemini',upload:maxSource}
  if(route.base===ark&&['chat','responses'].includes(route.format))return {inline:44*MiB,cloud:'方舟',upload:512_000_000}
  return {inline:7*MiB}
}

export async function inspect(ref){
  if(/^https:\/\//i.test(ref)){
    const u=new URL(ref)
    if(u.username||u.password||!/\.mp4$/i.test(u.pathname))throw Error('请使用 HTTPS MP4 直链。')
    return {url:u.href,hash:digest(u.href)}
  }
  if(!path.isAbsolute(ref)||!/\.mp4$/i.test(ref)||/^(\\\\|\/\/)/.test(ref)||
    (process.platform==='win32'&&!/^[a-z]:[\\/][^:]+$/i.test(ref)))throw Error('请指定本地 MP4 绝对路径。')
  const file=await realpath(ref)
  if(!/\.mp4$/i.test(file)||file.startsWith('\\\\'))throw Error('视频路径无效。')
  const h=await open(file,'r')
  try{
    const s=await h.stat()
    if(!s.isFile()||s.size>maxSource)throw Error('本地视频需为不超过 2 GB 的 MP4 文件。')
    const head=Buffer.alloc(12)
    await h.read(head,0,12,0)
    if(head.toString('ascii',4,8)!=='ftyp')throw Error('未识别到标准 MP4 文件头。')
    return {file,size:s.size,hash:identity(file,s)}
  }finally{await h.close()}
}

async function unchanged(source){
  if(identity(source.file,await stat(source.file))!==source.hash)throw Error('视频文件已改变，请重新指定。')
}
async function inline(source,budget){
  if(source.size>budget)throw Error('视频超过当前请求预算。')
  const h=await open(source.file,'r')
  try{
    const b=Buffer.alloc(source.size)
    let offset=0
    while(offset<b.length){
      const {bytesRead}=await h.read(b,offset,b.length-offset,offset)
      if(!bytesRead)throw Error('文件读取中断。')
      offset+=bytesRead
    }
    await unchanged(source)
    return 'data:video/mp4;base64,'+b.toString('base64')
  }finally{await h.close()}
}

async function binary(){
  const name=process.platform==='win32'?'ffmpeg.exe':'ffmpeg'
  const configured=process.env.OMNIBRIDGE_FFMPEG
  const beside=fileURLToPath(new URL('./'+name,import.meta.url))
  const dirs=(process.env.PATH||'').split(path.delimiter).filter(d=>path.isAbsolute(d)&&path.resolve(d)!==process.cwd())
  for(const p of [configured,beside,...dirs.map(d=>path.join(d,name))]){
    if(!p||!path.isAbsolute(p))continue
    try{await access(p);if((await stat(p)).isFile())return p}catch{}
  }
  throw Error('本地压缩需要 FFmpeg。请将它放在插件目录或设置 OMNIBRIDGE_FFMPEG 绝对路径，亦可使用 HTTPS 视频直链。')
}
const inputArgs=['-nostdin','-hide_banner','-protocol_whitelist','file','-f','mov']
async function lengthOf(bin,file,signal){
  let info
  try{info=(await execute(bin,[...inputArgs,'-i',file,'-map','0:v:0','-frames:v','1','-f','null','-'],{windowsHide:true,signal,timeout:30000})).stderr}
  catch{signal?.throwIfAborted();throw Error('FFmpeg 无法解码这段 MP4，请检查文件和编解码器。')}
  const m=info.match(/Duration:\s*(\d+):(\d+):([\d.]+)/)
  const seconds=m&&Number(m[1])*3600+Number(m[2])*60+Number(m[3])
  if(!seconds||!Number.isFinite(seconds))throw Error('无法确定视频时长，请改用 HTTPS 直链。')
  return seconds
}
export function split(seconds,budget){
  const count=Math.max(1,Math.ceil(seconds/Math.min(300,120*budget/(7*MiB))))
  return Array.from({length:count},(_,i)=>({start:i*seconds/count,length:seconds/count}))
}
const label=t=>[Math.floor(t/3600),Math.floor(t/60)%60,(t%60).toFixed(2)].map((v,i)=>String(v).padStart(i===2?5:2,'0')).join(':')
async function compress(source,part,budget,bin,signal){
  const dir=await mkdtemp(path.join(tmpdir(),'omnibridge-'))
  const file=path.join(dir,'part.mp4')
  try{
    for(const factor of [0.84,0.60,0.40]){
      signal?.throwIfAborted()
      const rate=Math.max(96,Math.min(2400,Math.floor(factor*budget*8/1000/part.length)-56))
      const side=rate<500?640:rate<950?854:1280
      const filter="fps=12,scale=w='min("+side+",iw)':h='min("+side+",ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1"
      const args=[...inputArgs,'-loglevel','error','-ss',String(part.start),'-i',source.file,'-t',String(part.length),
        '-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-vf',filter,
        '-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-threads','4','-b:v',rate+'k',
        '-maxrate',rate+'k','-bufsize',rate+'k','-c:a','aac','-ac','1','-b:a','48k','-movflags','+faststart','-y',file]
      try{await execute(bin,args,{windowsHide:true,signal,timeout:300000,maxBuffer:256*1024})}
      catch{signal?.throwIfAborted();throw Error('FFmpeg 转码失败，请确认支持 H.264 与 AAC，或使用 HTTPS 直链。')}
      const result=await inspect(file)
      if(result.size<=budget)return await inline(result,budget)
    }
    throw Error('压缩仍超过接口预算，未上传超限片段。')
  }finally{
    await unlink(file).catch(()=>{})
    await rmdir(dir).catch(()=>{})
  }
}

async function cloudFetch(url,options,signal){
  const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(1200000),...(signal?[signal]:[])])})
  if(!response.ok)throw Error('文件接口 HTTP '+response.status+'，未改投其他服务。')
  return response
}
async function upload(source,r,key,signal){
  const g=r.base===google
  const headers=g?{'x-goog-api-key':key}:{Authorization:'Bearer '+key}
  const blob=await openAsBlob(source.file,{type:'video/mp4'})
  let item
  if(g){
    const init=await cloudFetch('https://generativelanguage.googleapis.com/upload/v1beta/files',{
      method:'POST',headers:{...headers,'Content-Type':'application/json','X-Goog-Upload-Protocol':'resumable',
      'X-Goog-Upload-Command':'start','X-Goog-Upload-Header-Content-Length':String(source.size),'X-Goog-Upload-Header-Content-Type':'video/mp4'},
      body:JSON.stringify({file:{display_name:'OmniBridge'}})
    },signal)
    const target=new URL(init.headers.get('x-goog-upload-url'))
    if(target.origin!==new URL(google).origin||target.username||target.password)throw Error('文件上传地址不可信。')
    const result=await cloudFetch(target,{method:'POST',headers:{'X-Goog-Upload-Offset':'0','X-Goog-Upload-Command':'upload, finalize'},body:blob},signal)
    item=(await result.json()).file
  }else{
    const form=new FormData()
    form.set('purpose','user_data')
    form.set('preprocess_configs[video][model]',r.id)
    form.set('file',blob,'video.mp4')
    item=await (await cloudFetch(ark+'/files',{method:'POST',headers,body:form},signal)).json()
  }
  const id=g?item?.name?.replace(/^files\//,''):item?.id
  if(!id||!/^[a-zA-Z0-9_-]+$/.test(id))throw Error('文件接口未返回可用编号。')
  for(let i=0;i<120;i++){
    const state=String(g?item.state:item.status).toUpperCase()
    if(state==='ACTIVE'){
      if(g&&(!item.uri||new URL(item.uri).origin!==new URL(google).origin))throw Error('Gemini 文件 URI 无效。')
      return g?item.uri:{file_id:id}
    }
    if(!['PROCESSING','PENDING','UPLOADED'].includes(state))throw Error('云端视频处理未成功，请检查文件状态。')
    await delay(3000,undefined,{signal})
    item=await (await cloudFetch(r.base+'/files/'+id,{headers},signal)).json()
  }
  throw Error('等待云端视频处理超时。')
}

// Optional, explicit per-use OSS staging. Only a newly created random key is removed.
async function viaOss(source,bin,bucket,send,signal){
  const object='oss://'+bucket+'/omnibridge/'+randomUUID()+'.mp4'
  const run=(args,opts={})=>execute(bin,args,{windowsHide:true,timeout:1200000,maxBuffer:4*1024*1024,signal,...opts})
  let uploaded=false,result,failed=false
  try{
    await run(['cp',source.file,object,'--acl','private','-f'])
    uploaded=true
    await unchanged(source)
    const {stdout}=await run(['presign',object,'--expires-duration','30m'])
    const link=new URL(stdout.match(/https:\/\/[^\s"<>]+/)?.[0])
    if(!link.search||!link.pathname.endsWith(object.slice(object.lastIndexOf('/'))))throw Error()
    result=await send(link.href,'')
    if(result.answer.includes(link.search))result.answer=result.answer.replaceAll(link.search,'')
  }catch{failed=true}
  if(uploaded){
    try{await run(['rm',object,'-f'],{signal:undefined,timeout:30000})}
    catch{throw Error('临时对象清理未确认，请在 OSS 核对 '+object+'。请勿自动重试。')}
  }
  if(failed)throw Error('OSS 上传或模型调用未完成，请检查配置、权限和用量。临时对象路径 '+object)
  return result
}

export function transport(){
  // Bounded LRU of temporary encodings. Never write cache entries to disk.
  const cache=new Map(),uploads=new Map()
  let bytes=0
  function drop(k){
    if(cache.has(k)){bytes-=cache.get(k).length;cache.delete(k)}
  }
  function clear(id){
    for(const k of cache.keys())if(k.startsWith(id+'|'))drop(k)
    uploads.delete(id)
  }
  async function run({id,source,route,signal,choose,key,send}){
    const {inline:budget,cloud,upload:max}=limits(route)
    if(source.url)return send(source.url,'')
    await unchanged(source)
    if(source.size<=budget)return send(await inline(source,budget),'')
    const oss=process.env.OMNIBRIDGE_OSSUTIL,bucket=process.env.OMNIBRIDGE_OSS_BUCKET
    if(oss&&bucket&&route.base==='https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'&&
        /^qwen3\.[678]-/.test(route.id)&&path.isAbsolute(oss)&&/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)){
      const option=await choose('可选上传原片到 OSS '+bucket+'。签名链接有效 30 分钟，结束后尝试删除临时对象。会产生存储与流量费用。',['本地压缩','临时上传 OSS'])
      if(!option)return null
      if(option==='临时上传 OSS')return viaOss(source,oss,bucket,send,signal)
    }
    if(cloud&&source.size<=max){
      const token=await key()
      const fingerprint=digest(JSON.stringify([source.hash,route.provider,route.base,route.id,token]))
      const saved=uploads.get(id)
      if(saved?.fingerprint===fingerprint&&saved.until>Date.now()){
        try{return await send(saved.ref,'')}
        catch(error){uploads.delete(id);throw error}
      }
      const option=await choose('视频超过直传预算。上传原片会在 '+cloud+' 文件服务留存并可能计费；本地压缩会降低画质。',['上传原片','本地压缩'])
      if(!option)return null
      if(option==='上传原片'){
        const ref=await upload(source,route,token,signal)
        await unchanged(source)
        uploads.set(id,{fingerprint,ref,until:Date.now()+3600000})
        if(uploads.size>32)uploads.delete(uploads.keys().next().value)
        return send(ref,'')
      }
    }
    const bin=await binary()
    const seconds=await lengthOf(bin,source.file,signal)
    const parts=split(seconds,budget)
    if(parts.length>1&&!await choose('视频约 '+Math.ceil(seconds)+' 秒，将本地压缩为 '+parts.length+' 段并按顺序发送。每段调用一次模型，可能增加费用。',['继续']))return null
    const output=[]
    let truncated=false
    for(const [i,part] of parts.entries()){
      signal?.throwIfAborted()
      const k=[id,source.hash,budget,i].join('|')
      let data=cache.get(k)
      if(!data)data=await compress(source,part,budget,bin,signal)
      await unchanged(source)
      drop(k)
      cache.set(k,data);bytes+=data.length
      while(bytes>64*MiB)drop(cache.keys().next().value)
      const range=label(part.start)+'–'+label(part.start+part.length)
      const note=parts.length>1?'这是第 '+(i+1)+'/'+parts.length+' 段，原视频时间 '+range+'。请只描述本段相关证据，使用原视频时间轴，无相关画面时说明。':''
      let result
      try{result=await send(data,note)}
      catch(error){if(parts.length===1)throw error;throw Error('第 '+(i+1)+' 段调用失败，前 '+i+' 段可能已计费。'+error.message)}
      output.push((note?'['+range+']\n':'')+result.answer)
      truncated||=!!result.truncated
    }
    return {answer:output.join('\n\n'),truncated}
  }
  return {run,clear}
}
