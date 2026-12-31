import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../../supabase/functions/dcc-letter-request/handler.mjs';
import api from '../../request-api.js';
const ID='11111111-1111-1111-1111-111111111111';
const KEY='22222222-2222-2222-2222-222222222222';
const TOKEN='a'.repeat(64);
const ORIGIN='https://test.example';
const env={ENABLED:'true',ALLOWED_ORIGINS:ORIGIN,SUPABASE_URL:'https://test.supabase.co',SERVICE_ROLE_KEY:'server-only-test-key',TURNSTILE_SECRET:'test-secret',RATE_PEPPER:'test-pepper'};
const payload={name:'Employee',department:'Maintenance',type:'Outgoing letter',subject:'Test',date:'2027-01-01',whatsapp:'0812 0000 0000'};
const submit={action:'submit',payload,challenge:'challenge',requestKey:KEY};
const returnBody={action:'return',payload:{id:ID,token:TOKEN,reason:'Cancelled',unused:true},challenge:'challenge'};
const request=(body=submit,origin=ORIGIN)=>new Request('https://test.supabase.co/functions/v1/dcc-letter-request',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
function stub(opts={}){
 const calls=[];
 const fetcher=async(url,init)=>{
  calls.push({url,init});
  if(url.includes('siteverify'))return Response.json({success:opts.challenge!==false,hostname:opts.hostname||'test.example',action:opts.action||'dcc_letter_submit'});
  if(url.endsWith('dcc_letter_public_rate_check'))return Response.json(opts.throttle!==true);
  if(url.endsWith('dcc_letter_submit_public'))return Response.json(ID);
  if(url.endsWith('dcc_letter_return_public'))return opts.badReturn?Response.json({message:'private detail'},{status:400}):Response.json(null);
  throw Error('Unexpected call');
 };
 return {calls,fetcher};
}
test('public submit verifies challenge and rate, uses service-only RPC, returns only request ID',async()=>{
 const s=stub(),res=await createHandler(env,s.fetcher)(request());
 assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,id:ID});
 assert.equal(res.headers.get('access-control-allow-origin'),ORIGIN);
 assert.equal(s.calls.length,4);
 assert.match(s.calls[2].url,/rate_check$/);
 assert.match(JSON.parse(s.calls[2].init.body).p_bucket,/^[a-f0-9]{64}$/);
 const body=JSON.parse(s.calls[3].init.body);
 assert.equal(body.p_request_key,KEY);assert.equal(body.p_whatsapp,'6281200000000');
 assert.equal(s.calls[3].init.headers.Authorization,'Bearer '+env.SERVICE_ROLE_KEY);
 assert.ok(!s.calls[0].init.headers.Authorization);
});
test('live disabled, disallowed origins and invalid inputs never call backend',async()=>{
 const s=stub(),handler=createHandler(env,s.fetcher);
 assert.equal((await createHandler({...env,ENABLED:'false'},s.fetcher)(request())).status,503);
 assert.equal((await handler(request(submit,'https://untrusted.example'))).status,403);
 assert.equal((await handler(request({...submit,payload:{...payload,date:'2027-02-31'}}))).status,400);
 assert.equal((await handler(request({...submit,payload:{...payload,subject:'x'.repeat(9000)}}))).status,413);
 assert.equal(s.calls.length,0);
});
test('failed challenge and action mismatch are rejected before database access',async()=>{
 for(const opts of [{challenge:false},{hostname:'wrong.example'},{action:'dcc_letter_return'}]){
  const s=stub(opts);assert.equal((await createHandler(env,s.fetcher)(request())).status,400);assert.equal(s.calls.length,1);
 }
});
test('rate limit blocks mutation',async()=>{
 const s=stub({throttle:true});assert.equal((await createHandler(env,s.fetcher)(request())).status,429);
 assert.equal(s.calls.length,2);
});
test('return requires token and confirmation; public errors do not expose internal database details',async()=>{
 const s=stub({action:'dcc_letter_return',badReturn:true}),handler=createHandler(env,s.fetcher);
 assert.equal((await handler(request({...returnBody,payload:{...returnBody.payload,token:'invalid'}}))).status,400);
 assert.equal(s.calls.length,0);
 const res=await handler(request(returnBody));assert.equal(res.status,400);
 assert.ok(!(await res.text()).includes('private detail'));
 assert.ok(s.calls.at(-1).url.endsWith('dcc_letter_return_public'));
 const ok=stub({action:'dcc_letter_return'});
 assert.deepEqual(await (await createHandler(env,ok.fetcher)(request(returnBody))).json(),{ok:true,id:ID});
});
test('client adapter requires explicit live configuration and maps queue/detail RPCs',async()=>{
 globalThis.DCC_REQUESTS_CONFIG={mode:'demo'};globalThis.DCC_CONFIG={url:'https://test.supabase.co',publishableKey:'sb_publishable_test'};
 await assert.rejects(api.employee('submit',payload,'challenge',KEY),/disabled/);
 globalThis.DCC_REQUESTS_CONFIG={mode:'live',approvedProjectUrl:'https://wrong.supabase.co',turnstileSiteKey:'test'};
 assert.throws(api.config,/does not match/);
 globalThis.DCC_REQUESTS_CONFIG.approvedProjectUrl='https://test.supabase.co';
 const calls=[];
 const record={id:ID,requester_name:'Employee',letter_type:'Letter',letter_date:'2027-01-01',status:'Reserved',letter_number:'TEST-01',is_available:false};
 const client={rpc:async(name,params)=>{calls.push([name,params]);return {data:name==='dcc_letter_admin_queue'?[record]:name==='dcc_letter_admin_detail'?{...record,return_token:TOKEN,history:[{event_type:'Reserved',actor_name:'Admin',details:{letter_number:'TEST-01'}}]}:null,error:null}}};
 assert.equal((await api.queue(client))[0].returnToken,'');
 const detail=await api.detail(client,ID);assert.equal(detail.returnToken,TOKEN);assert.equal(detail.history[0].title,'Reserved');assert.equal(detail.mdlReady,false);
 const registered=api.mapRecord({...record,status:'Issued',mdl_record_id:'letter-request-'+ID});assert.equal(registered.mdlReady,true);assert.equal(registered.mdlRecordId,'letter-request-'+ID);
 await api.adminAction(client,'reserve',ID,{p_letter_code:'GOV'});assert.deepEqual(calls.at(-1),['dcc_letter_reserve',{p_request_id:ID,p_letter_code:'GOV'}]);
 await api.adminAction(client,'issue',ID,{p_confirm_used:true});assert.deepEqual(calls.at(-1),['dcc_letter_issue',{p_request_id:ID,p_confirm_used:true}]);
 await api.adminAction(client,'syncMdl',ID);assert.deepEqual(calls.at(-1),['dcc_letter_sync_issued',{p_request_id:ID}]);
 await assert.rejects(api.queue({rpc:async()=>({error:{message:'Access required'}})}),/Access required/);
});
test('legacy Available and new Obsolete records have the same terminal UI status',()=>{
 for(const status of ['Available','Obsolete']){
  const r=api.mapRecord({id:ID,status,is_available:true,letter_number:'TEST-01'});
  assert.equal(r.status,'Obsolete');assert.equal(Object.hasOwn(r,'isAvailable'),false);
 }
});
