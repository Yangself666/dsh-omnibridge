import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {apply} from '../index.mjs'
const providers={
 google:{models:['gemini-3.8-flash','gemini-3-pro-image'],apiKeyEnv:'GOOGLE_TEST'},
 ark:{baseURL:'https://ark.cn-beijing.volces.com/api/v3',models:['doubao-seed-2-0-pro-260215','ep-test'],apiKeyEnv:'ARK_TEST'},
 openrouter:{models:['vendor/vision','vendor/image'],apiKeyEnv:'OPENROUTER_TEST'},
 test:{baseURL:'https://example.org/api/v1',models:['local-vl'],apiKeyEnv:'GATEWAY_TEST'},
 bad:{baseURL:'http://untrusted.example.org',models:['fake'],apiKeyEnv:'BAD_TEST'}
}
import {tmpdir} from 'node:os'
import {after} from 'node:test'
const dir=fs.mkdtempSync(path.join(tmpdir(),'omnibridge-'))
const ref=path.join(dir,'test.mp4')
fs.writeFileSync(ref,Buffer.from('0000ftypfake-video-for-protocol-tests'))
after(()=>fs.rmSync(dir,{recursive:true,force:true}))
let answers=[],calls=[],keys=[],tool,media,current,turn=0,failure=false
const ctx={
 get:name=>name==='credentials'?{resolve:async k=>{keys.push(k);return {value:'mock-'+k}}}:{describe:()=>[{ns:'llm-pi-ai',value:{providers}}]},
 tools:{register:t=>{if(t.name==='video_vision')tool=t;else media=t}},
 userQuestions:{ask:async ({questions:[q]})=>{let a=answers.shift();assert(q.options.some(o=>o.label===a),JSON.stringify(q));return {answers:[{selected:[a]}]}}},
 llm:{listProviders:()=>Object.keys(providers).map(id=>({id})),listConfigurableProviders:()=>Object.keys(providers).map(provider=>({provider,settingsNs:'llm-pi-ai',settingsPath:['providers',provider]})),listModels:p=>providers[p].models.map(id=>({id,inputModalities:['image','text']}))}
}
apply(ctx)
const msg=(text,tool_=tool,id='test')=>tool_.execute({},{signal:new AbortController().signal,agent:{session:{id,deriveMessages:()=>[{id:String(++turn),role:'user',source:{kind:'user'},content:[{type:'text',text}]}]},model:{current:()=>current}}})
globalThis.fetch=async(url,o)=>{
 if(url.endsWith('?input_modalities=video')){
  assert.equal(o.headers,undefined)
  return Response.json({data:[{id:'vendor/vision',architecture:{input_modalities:['video'],output_modalities:['text']}}]})
 }
 assert.equal(o.redirect,'error')
 const b=JSON.parse(o.body)
 calls.push([url,b,o.headers])
 if(failure)return new Response('',{status:403})
 if(url.endsWith('/interactions'))return Response.json({steps:[{type:'model_output',content:[{type:'text',text:'gemini-ok'}]}]})
 if(url.endsWith('/responses'))return Response.json({output:[{type:'message',content:[{type:'output_text',text:'router-ok'}]}]})
 return Response.json({choices:[{message:{content:'chat-ok'}}]})
}
const prompt='视频 "'+ref+'" 介绍画面'
current={provider:'google',model:'gemini-3.8-flash'}
const listing=await msg('媒体模型列表',media)
console.log(listing)
assert(!listing.includes('gemini-3-pro-image')&&!listing.includes('vendor/image'))
answers=['继续']
assert.match(await msg(prompt),/gemini-ok/)
assert.equal(calls[0][2]['x-goog-api-key'],'mock-GOOGLE_TEST')
assert.equal(calls[0][1].input[0].data,fs.readFileSync(ref).toString('base64'))
assert.equal(calls[0][1].store,false)
await msg('视频追问 接下来呢')
assert.match(calls[1][1].input[1].text,/gemini-ok/)
current={provider:'openrouter',model:'vendor/vision'}
answers=['取消'];await msg('视频追问 再看看');assert.equal(calls.length,2)
answers=['继续'];assert.match(await msg('视频追问 细节'),/router-ok/)
assert.equal(calls[2][0],'https://openrouter.ai/api/v1/responses')
assert.equal(calls[2][1].input.length,1)
assert.equal(calls[2][1].input[0].content[0].type,'input_video')
current={provider:'ark',model:'doubao-seed-2-0-pro-260215'}
answers=['继续'];assert.match(await msg('视频追问 动作'),/chat-ok/)
assert.equal(calls[3][2].Authorization,'Bearer mock-ARK_TEST')
assert.equal(calls[3][1].messages.length,2)
assert.equal(calls[3][0],'https://ark.cn-beijing.volces.com/api/v3/chat/completions')
answers=['test','local-vl','Chat Completions · video_url'];await msg('配置视频模型')
answers=['继续'];await msg(prompt)
assert.equal(calls[4][0],'https://example.org/api/v1/chat/completions')
assert.equal(calls[4][2].Authorization,'Bearer mock-GATEWAY_TEST')
failure=true;await assert.rejects(msg('视频追问 内容'),/403/);assert.equal(calls.length,6)
providers.test.baseURL='https://other.example.org'
await assert.rejects(msg('视频追问 内容'),/地址发生变化/)
assert.equal(calls.length,6)
await msg('跟随当前模型')
assert(!keys.some(k=>k.includes('QWEN')))
console.log('PASS Gemini, Ark, OpenRouter, custom, no Qwen, cancel, isolation, errors, URL change')
