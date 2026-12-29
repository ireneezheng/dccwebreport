const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const {stripTypeScriptTypes}=require("node:module");
// Execute the actual deployed TypeScript handler in a VM, replacing only the
// external SDK import and Deno runtime with test doubles. No real users or calls.
const code=stripTypeScriptTypes(fs.readFileSync(path.join(__dirname,"../../../supabase/functions/dcc-username-login/index.ts"),"utf8").replace(/^import \{ createClient \} from [^;]+;$/m,"const createClient=globalThis.__createClient;"),{mode:"strip"});
const config={SUPABASE_URL:"https://qa.supabase.co",SUPABASE_ANON_KEY:"test-public-key",SUPABASE_SERVICE_ROLE_KEY:"test-server-only",DCC_LOGIN_PEPPER:"test-pepper",ALLOWED_ORIGINS:"https://test.example"};
function harness(opts={}){
 let handler;const calls=[];
 const admin={
  rpc:async(name,args)=>{calls.push({rpc:name,args});return opts.rateError?{error:{message:"offline"}}:{data:!opts.limited,error:null}},
  from:()=>({select:()=>({eq:(field,name)=>({maybeSingle:async()=>{calls.push({lookup:name});return {data:name==="irene"&&!opts.missing?{user_id:"A"}:null,error:null}}})})}),
  auth:{admin:{getUserById:async(id)=>({data:{user:{email:"mock@example.invalid"}},error:null})}}
 };
 const createClient=(url,key)=>{calls.push({client:key});if(key===config.SUPABASE_SERVICE_ROLE_KEY)return admin;
  return {auth:{signInWithPassword:async input=>{calls.push({signin:input.email});return opts.badPassword?{error:{message:"wrong"}}:{data:{session:{access_token:"session-access",refresh_token:"session-refresh",expires_in:3600,token_type:"bearer"},user:{id:opts.mismatch?"B":"A"}},error:null}}}};
 };
 vm.runInNewContext(code,{__createClient:createClient,Deno:{env:{get:k=>config[k]},serve:fn=>{handler=fn}},crypto:globalThis.crypto,TextEncoder,Uint8Array,Request,Response,console:{error(){}}});
 return {handler,calls};
}
const make=(body={username:" Irene ",password:"test-password"},origin="https://test.example",method="POST")=>new Request("https://qa.supabase.co/functions/v1/dcc-username-login",{method,headers:{Origin:origin,"Content-Type":"application/json"},body:method==="POST"?JSON.stringify(body):undefined});
test("username Edge Function rejects unknown origin and invalid credentials before lookup",async()=>{
 const h=harness();assert.equal((await h.handler(make(undefined,"https://other.example"))).status,403);
 assert.equal((await h.handler(make({username:"!bad",password:"x"}))).status,401);
 assert.equal((await h.handler(make(undefined,"https://test.example","OPTIONS"))).status,204);
 assert.equal(h.calls.length,1,"only initial service client is created");
});
test("username Edge Function rate limits and fails closed if throttling unavailable",async()=>{
 for(const [opts,status] of [[{limited:true},429],[{rateError:true},503]]){
  const h=harness(opts);assert.equal((await h.handler(make())).status,status);assert.ok(!h.calls.some(x=>x.lookup));
 }
});
test("username Edge Function does not enumerate accounts or accept another user identity",async()=>{
 const unknown=harness({missing:true}),bad=harness({badPassword:true}),mismatch=harness({mismatch:true});
 const responses=await Promise.all([unknown.handler(make()),bad.handler(make()),mismatch.handler(make())]);
 for(const r of responses){assert.equal(r.status,401);assert.deepEqual(await r.json(),{error:"Invalid username or password"})}
});
test("successful username login returns a minimal session; separate auth client each attempt",async()=>{
 const h=harness();for(let i=0;i<2;i++){
  const r=await h.handler(make());assert.equal(r.status,200);assert.deepEqual(await r.json(),{access_token:"session-access",refresh_token:"session-refresh",expires_in:3600,token_type:"bearer"});
 }
 assert.equal(h.calls.filter(x=>x.client===config.SUPABASE_ANON_KEY).length,2);
 assert.ok(h.calls.filter(x=>x.rpc).every(x=>/^[a-f0-9]{64}$/.test(x.args.supplied_hash)));
});
