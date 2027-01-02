// Public gateway: only verified, rate-limited, token-bound employee RPCs.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, token=/^[a-f0-9]{64}$/;
// Only new public submissions use this allowlist; existing requests remain trackable.
const types=new Set(["ncr","memo","mom","moc","mou","fs"]);
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
const bad=()=>new HttpError(400,"Invalid request information or tracking code.");
function str(v,max){if(typeof v!=="string"||!v.trim()||v.trim().length>max)throw bad();return v.trim()}
function fields(v){if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).length>20||Object.values(v).some(x=>typeof x!=="string"||x.length>1000))throw bad();return v}
export function validate(body){
 if(!body||typeof body!=="object"||!body.payload||!token.test(body.token||""))throw bad();
 const p=body.payload, challenge=str(body.challenge,2048);
 if(body.action==="submit"){
  if(!uuid.test(body.key||"")||!types.has(p.serviceType))throw bad();
  const data=fields(p.fields);let name,department;
  if(["ncr","fs"].includes(p.serviceType)){
   if(Object.keys(data).length!==3||!["registered","title","owner"].every(k=>Object.hasOwn(data,k)))throw bad();
   name=str(data.owner,100);str(data.registered,10);str(data.title,1000);department="";
  }else{name=str(p.name,100);department=str(p.department,80)}
  return {action:"submit",challenge,bucket:"submit:"+body.key,params:{p_key:body.key,p_token:body.token,p_type:p.serviceType,p_name:name,p_department:department,p_fields:data}};
 }
 if(!["status","revise"].includes(body.action)||!uuid.test(p.id||""))throw bad();
 const revise=body.action==="revise";if(revise&&(!Number.isInteger(p.version)||p.version<1))throw bad();
 return {action:body.action,challenge,bucket:"lookup:"+p.id,params:{p_id:p.id,p_token:body.token,p_action:body.action,p_fields:revise?fields(p.fields):null,p_version:revise?p.version:null}};
}
async function readJson(req){
 if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))throw new HttpError(415,"JSON required.");
 if(Number(req.headers.get("content-length")||0)>16384)throw new HttpError(413,"Request too large.");
 const reader=req.body?.getReader();if(!reader)throw bad();let size=0,chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();throw new HttpError(413,"Request too large.")}chunks.push(value)}}finally{reader.releaseLock()}
 const buffer=new Uint8Array(size);let pos=0;for(const c of chunks){buffer.set(c,pos);pos+=c.length}
 try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buffer))}catch{throw bad()}
}
export function createHandler(env,fetcher=fetch){
 const origins=new Set(String(env.ALLOWED_ORIGINS||"").split(",").map(x=>x.trim()).filter(Boolean));
 const ready=env.ENABLED==="true"&&env.SUPABASE_URL&&env.SERVICE_ROLE_KEY&&env.TURNSTILE_SECRET&&env.RATE_PEPPER&&origins.size;
 const headers=o=>({...origins.has(o)?{"Access-Control-Allow-Origin":o}:{}, "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin","Referrer-Policy":"no-referrer"});
 const reply=(o,status,data)=>new Response(JSON.stringify(data),{status,headers:headers(o)});
 async function rpc(name,params){let res;try{res=await fetcher(env.SUPABASE_URL.replace(/\/$/,"")+"/rest/v1/rpc/"+name,{method:"POST",headers:{"Content-Type":"application/json",apikey:env.SERVICE_ROLE_KEY,Authorization:"Bearer "+env.SERVICE_ROLE_KEY},body:JSON.stringify(params),signal:AbortSignal.timeout(10000)})}catch{throw new HttpError(503,"Service temporarily unavailable.")}
  if(!res.ok){if([400,409,422].includes(res.status))throw bad();throw new HttpError(503,"Service temporarily unavailable.")}
  return res.json();
 }
 let key;
 async function hash(v){key??=crypto.subtle.importKey("raw",new TextEncoder().encode(env.RATE_PEPPER),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const bytes=await crypto.subtle.sign("HMAC",await key,new TextEncoder().encode("dcc-service:"+v));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("")}
 return async req=>{
  const origin=req.headers.get("origin")||"";
  try{
   if(!origins.has(origin))return reply(origin,403,{ok:false,error:"Request origin not allowed."});
   if(!ready)return reply(origin,503,{ok:false,error:"Service requests are not enabled."});
   if(req.method==="OPTIONS")return new Response(null,{status:204,headers:headers(origin)});
   if(req.method!=="POST")return reply(origin,405,{ok:false,error:"POST required."});
   const v=validate(await readJson(req));
   let result;try{const r=await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret:env.TURNSTILE_SECRET,response:v.challenge}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error();result=await r.json()}catch{throw new HttpError(503,"Security verification unavailable.")}
   if(result?.success!==true||result.hostname!==new URL(origin).hostname||result.action!=="dcc_service_"+v.action)throw new HttpError(400,"Security verification failed or expired.");
   for(const [bucket,limit] of [["global",120],[v.bucket,8]])if(await rpc("dcc_service_public_rate_check",{p_bucket:await hash(bucket),p_limit:limit,p_window_seconds:600})!==true)throw new HttpError(429,"Too many requests. Try again later.");
   const data=await rpc(v.action==="submit"?"dcc_service_submit":"dcc_service_employee",v.params);
   if(v.action==="submit"){if(typeof data!=="string"||!uuid.test(data))throw new HttpError(503,"Request could not be confirmed. Retry.");return reply(origin,200,{ok:true,id:data})}
   if(!data?.id)throw bad();return reply(origin,200,{ok:true,request:data});
  }catch(err){const e=err instanceof HttpError?err:new HttpError(500,"Service request failed.");return reply(origin,e.status,{ok:false,error:e.message})}
 };
}
