import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.mjs'

test('Token Plan video consent, memory, image prompt, cancellation and duplicate calls', async t => {
  const provider = 'qwen-token-plan-individual-cn'
  const model = 'qwen3.8-flash'
  const tools = new Map()
  let choice = '取消'
  const messages = []
  const calls = []
  const agent = {
    model: { current: () => ({provider, model}) },
    session: { id: 'test', deriveMessages: () => messages }
  }
  apply({
    tools: {register: tool => tools.set(tool.name,tool)},
    llm: {
      listProviders: () => [{id:provider}],
      listModels: async () => [{id:model,inputModalities:['text','image']}]
    },
    get: key => key === 'credentials' ? {resolve: async () => ({value:'mock'})} : undefined,
    userQuestions: {ask: async ({questions:[q]}) => {
      assert(q.options.some(o=>o.label===choice))
      return {answers:[{selected:[choice]}]}
    }}
  })
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const body = JSON.parse(options.body)
    calls.push(body)
    assert.equal(new URL(url).host,'token-plan.cn-beijing.maas.aliyuncs.com')
    if(url.endsWith('chat/completions')) return Response.json({choices:[{message:{content:'mock answer'}}]})
    return Response.json({output:{choices:[{message:{content:[{image:'https://example.org/result.png'}]}}]}})
  })
  const run = (text,args) => {
    if(text) messages.push({role:'user',id:String(messages.length),source:{kind:'user'},content:[{type:'text',text}]})
    return tools.get(args?'token_plan_media':'video_vision').execute(args||{},{agent})
  }
  const input = '视频 "https://example.org/demo.mp4" 介绍画面'
  await run(input)
  assert.equal(calls.length,0)
  choice='继续'
  await run(input)
  await run('视频追问 第一秒呢？')
  assert.equal(calls[1].messages.length,4)
  assert.equal(calls[1].messages.at(-1).content[0].video_url.url,'https://example.org/demo.mp4')
  await run('视频清除')
  await assert.rejects(run('视频追问 还有吗？'))
  const args={action:'image',prompt:'a lighthouse'}
  choice='qwen-image-3.0-pro'
  assert.match(await run('画一张灯塔',args),/result.png/)
  await run(null,args)
  assert.equal(calls.length,3)
  assert.equal(calls[2].input.messages[0].content[0].text,args.prompt)
})
