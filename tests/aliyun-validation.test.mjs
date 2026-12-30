import test from 'node:test';
import assert from 'node:assert/strict';
import {validateIntegration} from '../scripts/aliyun-validation.mjs';

function mock(mode){
 return async (url,options)=>{
  assert.equal(url,'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions');
  const {messages}=JSON.parse(options.body),payload=JSON.parse(messages[1].content);
  const index=Array.isArray(payload)?payload.findIndex(m=>m.text.includes('私人')):-1;
  const content=index>=0?{flags:[{index:mode==='wrong'?1-index:index,category:'private'}]}:{summary:'借址',action:'確認需求',missing:'文件'};
  return Response.json({usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7},choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]});
 };
}
test('release verification requires real handler results for all three AI features, independent of local flags',async()=>{
 const r=await validateIntegration('mock',mock('ok'));
 assert.equal(r.calls.length,3);
 assert.equal(r.officialExcluded,true);
 await assert.rejects(validateIntegration('mock',mock('wrong')),/accuracy/);
 let calls=0;
 await assert.rejects(validateIntegration('mock',async()=>{calls++;return new Response(null,{status:401});}),/Validation failed/);
 assert.equal(calls,1);
});
