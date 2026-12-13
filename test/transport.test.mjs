import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,truncate,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {inspect,transport,limits,split} from '../transport.mjs'

async function fixture(t,bytes){
  const dir=await mkdtemp(path.join(tmpdir(),'omnibridge-test-'))
  const file=path.join(dir,'large.mp4')
  await writeFile(file,'0000ftypmock')
  t.after(async()=>{await unlink(file);await rmdir(dir)})
  await truncate(file,bytes)
  return inspect(file)
}
const google={provider:'google',id:'gemini-test',base:'https://generativelanguage.googleapis.com/v1beta',format:'gemini'}
const ark={provider:'ark',id:'doubao-seed-2-0-pro',base:'https://ark.cn-beijing.volces.com/api/v3',format:'chat'}

test('source metadata is independent of inline transport limits',async t=>{
  const source=await fixture(t,17_000_000)
  assert.equal(source.size,17_000_000)
  assert.equal(source.url,undefined)
  assert.equal(split(186,limits({base:'qwen'}).inline).length,2)
  assert.equal(split(186,limits(ark).inline).length,1)
  assert.equal(split(7200,limits({base:'custom'}).inline).length,60)
  await truncate(source.file,100)
  await assert.rejects(transport().run({source,route:google}),/已改变/)
})
test('Files cancellation does not upload or infer',async t=>{
  const source=await fixture(t,16_000_000)
  t.mock.method(globalThis,'fetch',async()=>assert.fail('unexpected upload'))
  const result=await transport().run({id:'a',source,route:google,key:async()=>'mock',choose:async()=>undefined,send:()=>assert.fail()})
  assert.equal(result,null)
})
test('Gemini streams the original and reuses the URI only within one session',async t=>{
  const source=await fixture(t,16_000_000)
  let posts=0, confirms=0
  const uri=google.base+'/files/mock'
  t.mock.method(globalThis,'fetch',async (url,opt)=>{
    posts++
    assert.equal(opt.redirect,'error')
    if(String(url).endsWith('/files'))return new Response(null,{headers:{'x-goog-upload-url':google.base+'/upload'}})
    assert.equal(opt.body.size,source.size)
    assert.equal(opt.headers['x-goog-api-key'],undefined)
    return Response.json({file:{name:'files/mock',state:'ACTIVE',uri}})
  })
  const pipeline=transport()
  const input={id:'a',source,route:google,key:async()=>'mock',choose:async()=>{confirms++;return '上传原片'},send:async value=>value}
  assert.equal(await pipeline.run(input),uri)
  assert.equal(await pipeline.run(input),uri)
  assert.equal(posts,2)
  await pipeline.run({...input,id:'b'})
  pipeline.clear('a')
  await pipeline.run(input)
  assert.equal(confirms,3)
})
test('Ark multipart uses a file ID and no public URL',async t=>{
  const source=await fixture(t,47_000_000)
  t.mock.method(globalThis,'fetch',async(url,opt)=>{
    assert.equal(url,ark.base+'/files')
    assert.equal(opt.body.get('file').size,source.size)
    assert.equal(opt.body.get('purpose'),'user_data')
    return Response.json({id:'file-test',status:'active'})
  })
  const result=await transport().run({id:'a',source,route:ark,key:async()=>'mock',choose:async()=>'上传原片',send:async value=>value})
  assert.deepEqual(result,{file_id:'file-test'})
})
