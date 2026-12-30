import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../../supabase/functions/dcc-zoom-request/handler.mjs';
const id='11111111-1111-4111-8111-111111111111',token='a'.repeat(64);
const origin='https://test.example',env={ENABLED:'true',ALLOWED_ORIGINS:origin,SUPABASE_URL:'https://test.supabase.co',SERVICE_ROLE_KEY:'server-only',TURNSTILE_SECRET:'test-secret',RATE_PEPPER:'test-pepper'};
const payload={id,token,name:'Employee',department:'TS',title:'Test',date:'2027-01-01',start:'09:00',end:'10:00',participants:'Test team',translator:'Yes',recording:'No',notes:''};
const request=(action='submit',p=payload,o=origin)=>new Request('https://test.supabase.co/functions/v1/dcc-zoom-request',{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify({action,payload:p,challenge:'test'})});
function mock(action='submit',options={}){
 const calls=[];const fetcher=async(url,init)=>{
  calls.push([url,init]);if(url.includes('siteverify'))return Response.json({success:options.success!==false,hostname:options.hostname||'test.example',action:options.challengeAction||'dcc_zoom_'+action});
  if(url.endsWith('dcc_letter_public_rate_check'))return Response.json(!options.throttled);
  if(url.endsWith('dcc_zoom_'+action))return options.invalid?Response.json({message:'private error'},{status:400}):Response.json({id,version:1,payload:{title:'Test'},status:'Pending Review'});
  throw Error('unexpected call');
 };return {calls,fetcher};
}
test('all three public operations are CAPTCHA-gated and rate limited, only server calls RPC',async()=>{
 for(const action of ['submit','status','resubmit']){
  const m=mock(action);const res=await createHandler(env,m.fetcher)(request(action,action==='status'?{id,token}:{...payload,version:2}));
  assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal((await res.json()).record.id,id);
  assert.equal(m.calls.length,4);
  const [url,init]=m.calls.at(-1);assert.ok(url.endsWith('dcc_zoom_'+action));assert.equal(init.headers.Authorization,'Bearer server-only');
  const data=JSON.parse(init.body);assert.equal(data.p_id,id);assert.equal(data.p_token,token);
  if(action!=='status')assert.equal(Object.hasOwn(data.p_payload,'whatsapp'),false);
  if(action==='resubmit')assert.equal(data.p_version,2);
  assert.notEqual(JSON.parse(m.calls[1][1].body).p_bucket,JSON.parse(m.calls[2][1].body).p_bucket);
 }
});
test('disabled mode, origin, bad token, invalid timerange, unknown action, oversized body fail closed',async()=>{
 const m=mock(),h=createHandler(env,m.fetcher);
 assert.equal((await createHandler({...env,ENABLED:'false'},m.fetcher)(request())).status,503);
 assert.equal((await h(request('submit',payload,'https://wrong.example'))).status,403);
 for(const p of [{...payload,token:'bad'},{...payload,start:'10:00'},{...payload,date:'2027-02-31'},{...payload,translator:'Maybe'}])assert.equal((await h(request('submit',p))).status,400);
 assert.equal((await h(request('list'))).status,400);
 assert.equal((await h(request('submit',{...payload,title:'x'.repeat(9000)}))).status,413);
 assert.equal(m.calls.length,0);
});
test('hostname or action mismatch, throttling and private status errors',async()=>{
 for(const options of [{success:false},{hostname:'wrong.example'},{challengeAction:'dcc_letter_status'}]){
  const m=mock('status',options);assert.equal((await createHandler(env,m.fetcher)(request('status',{id,token}))).status,400);assert.equal(m.calls.length,1);
 }
 const limit=mock('status',{throttled:true});assert.equal((await createHandler(env,limit.fetcher)(request('status',{id,token}))).status,429);assert.equal(limit.calls.length,2);
 const invalid=mock('status',{invalid:true});const result=await createHandler(env,invalid.fetcher)(request('status',{id,token}));assert.equal(result.status,400);assert.ok(!(await result.text()).includes('private error'));
});
test('contact-free submission ignores legacy contact and rate limits by normalized requester',async()=>{
 const a=mock(),b=mock();
 assert.equal((await createHandler(env,a.fetcher)(request('submit',payload))).status,200);
 assert.equal((await createHandler(env,b.fetcher)(request('submit',{...payload,name:' EMPLOYEE ',department:'ts',whatsapp:'not a phone'}))).status,200);
 const bucket=m=>JSON.parse(m.calls[2][1].body).p_bucket;
 assert.equal(bucket(a),bucket(b));
 assert.equal(Object.hasOwn(JSON.parse(b.calls[3][1].body).p_payload,'whatsapp'),false);
});
