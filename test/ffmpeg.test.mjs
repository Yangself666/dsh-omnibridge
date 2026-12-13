import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {builds} from '../ffmpeg-builds.mjs'
import {ensureFFmpeg} from '../ffmpeg.mjs'

test('every build pins an HTTPS wheel and an embedded binary',()=>{
  for(const b of Object.values(builds)){
    assert.equal(new URL(b.url).origin,'https://files.pythonhosted.org')
    assert.match(b.sha256,/^[a-f0-9]{64}$/)
    assert.match(b.binarySha256,/^[a-f0-9]{64}$/)
    assert(b.start>0 && b.length>0 && b.start+b.length<=b.bytes && b.unpacked>0)
  }
})

test('cancel skips download and corrupt downloads leave no files',{
  skip:!builds[process.platform+'-'+process.arch]
},async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'omnibridge-test-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response('invalid'))
  const opts={root,candidates:[],choose:async()=>undefined}
  assert.equal(await ensureFFmpeg(opts),null)
  assert.equal(fetch.mock.callCount(),0)
  await assert.rejects(ensureFFmpeg({...opts,choose:async(_,labels)=>labels[1]}),/SHA-256/)
  assert.equal(fetch.mock.callCount(),1)
  assert(!(await readdir(root,{recursive:true,withFileTypes:true})).some(x=>x.isFile()))
})

test('blocked server and stalled response abort once and remove partial files',{
  skip:!builds[process.platform+'-'+process.arch],timeout:25000
},async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'omnibridge-network-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const opts={root,candidates:[],choose:async()=> '安装 FFmpeg',deadlines:{connect:100,idle:100}}
  const request=t.mock.method(globalThis,'fetch',async(_,{signal})=>
    new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})))
  await assert.rejects(ensureFFmpeg(opts),/5 秒内/)
  request.mock.mockImplementation(async()=>new Response(new ReadableStream({
    start(controller){controller.enqueue(new Uint8Array([1,2,3]))}
  })))
  await assert.rejects(ensureFFmpeg(opts),/10 秒无数据/)
  assert.equal(request.mock.callCount(),2)
  assert(!(await readdir(root,{recursive:true,withFileTypes:true})).some(x=>x.isFile()))
})
