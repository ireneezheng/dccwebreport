const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),mdl=require("../../../services.js");
const id="73000000-0000-0000-0000-000000000001",token="a".repeat(64),origin="https://example.test";
const body={action:"submit",key:id,token,challenge:"verified",payload:{serviceType:"mou",name:"QA",department:"DCC",fields:{title:"MOU",registered:"2027-01-01"}}};
test("SQL validation manifest matches the eight Word service definitions and FS workbook definition",()=>{
 const sql=fs.readFileSync("supabase/service-requests.sql","utf8"),data=JSON.parse(sql.split("$manifest$")[1]);assert.equal(Object.keys(data).length,9);
 for(const d of [...mdl.defs.slice(0,8),mdl.byId("fs")]){assert.deepEqual(data[d.id].required,d.fields.filter(x=>x.required).map(x=>x.key));assert.deepEqual(data[d.id].keys,d.fields.map(x=>x.key));assert.deepEqual(data[d.id].dates,d.fields.filter(x=>x.type==="date").map(x=>x.key));assert.equal(data[d.id].pattern,d.pattern instanceof RegExp?d.pattern.source:null)}
});
test("new public submission whitelist agrees with MDL registry without removing legacy records",async()=>{
 const {validate}=await import("../../../supabase/functions/dcc-service-request/handler.mjs");
 const allowed=mdl.publicRequestDefs.map(d=>d.id);
 assert.deepEqual(allowed,["ncr","memo","mom","moc","mou","fs"]);
 for(const d of mdl.defs){
  const req={...body,payload:{...body.payload,serviceType:d.id,fields:["ncr","fs"].includes(d.id)?{registered:"2027-01-01",title:"NCR QA",owner:"QA"}:body.payload.fields}};
  if(allowed.includes(d.id))assert.equal(validate(req).params.p_type,d.id);
  else assert.throws(()=>validate(req),/Invalid request information/);
 }
 // Tracking and revision are token-bound and do not depend on a new-submission category.
 assert.equal(validate({...body,action:"status",payload:{id}}).params.p_id,id);
 assert.equal(validate({...body,action:"revise",payload:{id,version:2,fields:{title:"Legacy request"}}}).params.p_version,2);
});
for(const type of ["ncr","fs"]) test(type+" public submission accepts exactly Date, Document Subject and Prepared By without separate employee metadata",async()=>{
 const {validate}=await import("../../../supabase/functions/dcc-service-request/handler.mjs");
 const fields={registered:"2027-01-01",title:"NCR QA",owner:"QA Preparer"};
 const request={...body,payload:{serviceType:type,fields}};
 const result=validate(request);assert.deepEqual(result.params,{p_key:id,p_token:token,p_type:type,p_name:"QA Preparer",p_department:"",p_fields:fields});
 for(const key of Object.keys(fields)){
  const copy={...fields};delete copy[key];
  assert.throws(()=>validate({...request,payload:{...request.payload,fields:copy}}),/Invalid request information/);
  assert.throws(()=>validate({...request,payload:{...request.payload,fields:{...fields,[key]:" "}}}),/Invalid request information/);
 }
 for(const key of ["docNo","hardCopy","rackNo","remarks"]){
  assert.throws(()=>validate({...request,payload:{...request.payload,fields:{...fields,[key]:"admin only"}}}),/Invalid request information/);
 }
});
test("employee gateway enforces allowed origin, challenge, whitelist and invokes only private RPC",async()=>{
 const {createHandler}=await import("../../../supabase/functions/dcc-service-request/handler.mjs");const calls=[];
 const handler=createHandler({ENABLED:"true",SUPABASE_URL:"https://db.example",SERVICE_ROLE_KEY:"secret",TURNSTILE_SECRET:"secret",RATE_PEPPER:"pepper",ALLOWED_ORIGINS:origin},async(url,opts)=>{calls.push(url);if(url.includes("siteverify"))return Response.json({success:true,hostname:"example.test",action:"dcc_service_submit"});if(url.endsWith("/dcc_service_public_rate_check"))return Response.json(true);assert.ok(url.endsWith("dcc_service_submit"));assert.equal(JSON.parse(opts.body).p_type,"mou");return Response.json(id)});
 const req=(b,o=origin)=>new Request("https://db.example",{method:"POST",headers:{origin:o,"content-type":"application/json"},body:JSON.stringify(b)});
 assert.equal((await handler(req(body,"https://evil.test"))).status,403);
 for(const serviceType of ["letter-out","trans-out","trans-in","contract"]){
  assert.equal((await handler(req({...body,payload:{...body.payload,serviceType}}))).status,400);
 }
 assert.equal(calls.length,0);
 const good=await handler(req(body));assert.equal(good.status,200);assert.equal((await good.json()).id,id);assert.equal(calls.length,4);assert.equal(calls.filter(u=>u.endsWith("/dcc_service_public_rate_check")).length,2);assert.ok(calls.every(u=>!u.includes("dcc_letter_")));
 assert.equal((await handler(req({...body,token:"bad"}))).status,400);
});
test("completion adapter passes explicit version, action and fields to the authenticated RPC",async()=>{
 const api=require("../../../service-request-api.js");global.DCC_REQUESTS_CONFIG={serviceMode:"live",approvedProjectUrl:"https://qa.supabase.co",turnstileSiteKey:"test"};global.DCC_CONFIG={url:"https://qa.supabase.co",publishableKey:"sb_publishable_test"};
 const calls=[];const client={rpc:async(name,params)=>{calls.push([name,params]);return {data:{mdl_record_id:"service-request-"+id}}}};
 await api.action(client,id,4,"complete","",{docNo:"QA"});assert.deepEqual(calls[0],["dcc_service_admin_action",{p_id:id,p_version:4,p_action:"complete",p_note:"",p_fields:{docNo:"QA"}}]);
 global.DCC_REQUESTS_CONFIG.releasePending=true;await assert.rejects(api.action(client,id,4,"complete"),/disabled/);
 delete global.DCC_REQUESTS_CONFIG;delete global.DCC_CONFIG;
});

test("service-only throttling fails closed before creating the employee request",async()=>{
 const {createHandler}=await import("../../../supabase/functions/dcc-service-request/handler.mjs"),calls=[];
 const handler=createHandler({ENABLED:"true",SUPABASE_URL:"https://db.example",SERVICE_ROLE_KEY:"secret",TURNSTILE_SECRET:"secret",RATE_PEPPER:"pepper",ALLOWED_ORIGINS:origin},async(url)=>{calls.push(url);if(url.includes("siteverify"))return Response.json({success:true,hostname:"example.test",action:"dcc_service_submit"});assert.ok(url.endsWith("/dcc_service_public_rate_check"));return Response.json(false)});
 const req=new Request("https://db.example",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
 assert.equal((await handler(req)).status,429);assert.equal(calls.length,2);
});
