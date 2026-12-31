import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {build} from 'esbuild';

test('actual Worker fetch accepts text and vision requests and refuses redirects',async()=>{
 const {outputFiles}=await build({bundle:true,format:'esm',write:false,stdin:{resolveDir:process.cwd(),contents:`
 import {replyHint} from './dist/reply-hint.js';
 import {privateDocument} from './dist/document-vision.js';
 const DB={prepare:()=>({bind:()=>({first:async()=>({id:'fixture',role:'operator_owner'}),run:async()=>({meta:{changes:1}}),all:async()=>({results:[]})})}),batch:async()=>[]};
 const env={DB,DASHSCOPE_API_KEY:'synthetic',QWEN_OPERATOR_ID:'test'};
 const a={role:'operator_owner',operator_id:'test',id:'fixture'};
 export default {async fetch(req){
  try{
   if(req.url.endsWith('/page'))return await privateDocument(env,a,'room',{action:'vision',message:'page1',page:1,image:'data:image/jpeg;base64,/9j/AAAA'});
   return await replyHint(env,a,[{role:'customer',text:'借址登記如何申請？'}]);
  }catch(e){return Response.json({error:e.message},{status:e.status||500});}
 }}
 `}});
 let status=200;
 const calls=[];
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:outputFiles[0].text,compatibilityDate:'2026-10-04',
  outboundService:async req=>{
   calls.push(req.url);
   if(status===302)return Response.redirect('https://example.invalid/denied');
   if(status!==200)return new Response(null,{status});
   const {model}=await req.json();
   const result=model==='qwen-plus'?{hint:'請問預計登記的縣市？'}:{文件類型:'營登'};
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]});
  }}));
 try{
  const ask=async path=>(await mf.dispatchFetch('http://localhost/'+path)).json();
  const answer=await ask('text');assert.ok(answer.hint,JSON.stringify(answer));assert.equal(answer.hint,'請問預計登記的縣市?');
  assert.equal((await ask('page')).state,'ready');
  status=302;assert.match((await ask('text')).error,/302/);
  status=429;assert.match((await ask('text')).error,/限制請求量/);
  assert.deepEqual(calls,Array(4).fill('https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions'));
 }finally{await mf.dispose();}
});
