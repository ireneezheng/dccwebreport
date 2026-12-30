// Infrastructure-independent handler: callable in Deno and in Node tests.
// The service key and challenge secret are injected server-side only.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN=/^[0-9a-f]{64}$/i;
const MAX_BYTES=8192;
class HttpError extends Error {constructor(status,message){super(message);this.status=status;}}
const invalid=()=>new HttpError(400,"Please check the required request information.");
const text=(x,max)=>{if(typeof x!=="string")throw invalid();const v=x.trim();if(!v||v.length>max)throw invalid();return v;};
const validDate=x=>{
  if(typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(x)||Number(x.slice(0,4))<2000||Number(x.slice(0,4))>2199)throw invalid();
  const d=new Date(x+"T00:00:00Z");if(!Number.isFinite(d.valueOf())||d.toISOString().slice(0,10)!==x)throw invalid();return x;
};
function validate(body){
  if(!body||typeof body!=="object"||Array.isArray(body)||!body.payload||typeof body.payload!=="object"||Array.isArray(body.payload))throw invalid();
  const p=body.payload,challenge=text(body.challenge,2048);
  if(!["submit","status","resubmit"].includes(body.action)||typeof p.id!=="string"||!UUID.test(p.id)||typeof p.token!=="string"||!TOKEN.test(p.token))throw invalid();
  const params={p_id:p.id.toLowerCase(),p_token:p.token.toLowerCase()};
  let bucket="request:"+params.p_id;
  if(body.action!=="status"){
    const phone=text(p.whatsapp,30).replace(/[^0-9]/g,"").replace(/^0/,"62");
    if(!/^[1-9][0-9]{7,14}$/.test(phone))throw invalid();
    if(!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(p.start)||!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(p.end)||p.start>=p.end||!["Yes","No"].includes(p.translator)||!["Yes","No"].includes(p.recording))throw invalid();
    if(typeof p.notes!=="string"||p.notes.trim().length>400)throw invalid();
    params.p_payload={name:text(p.name,100),department:text(p.department,80),title:text(p.title,200),date:validDate(p.date),start:p.start,end:p.end,participants:text(p.participants,400),translator:p.translator,recording:p.recording,whatsapp:phone,notes:p.notes.trim()};
    if(body.action==="submit")bucket="submit:"+phone;
    else {
      if(!Number.isSafeInteger(p.version)||p.version<1||p.version>2147483647)throw invalid();
      params.p_version=p.version;
    }
  }
  return {action:body.action,challenge,bucket,params};
}
async function readJson(req){
  if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))throw new HttpError(415,"JSON request required.");
  const length=Number(req.headers.get("content-length")||0);
  if(length>MAX_BYTES)throw new HttpError(413,"Request is too large.");
  const reader=req.body?.getReader();if(!reader)throw invalid();
  let total=0,chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
    if(total>MAX_BYTES){await reader.cancel();throw new HttpError(413,"Request is too large.");}chunks.push(value);}
  }finally{reader.releaseLock();}
  const data=new Uint8Array(total);let pos=0;for(const chunk of chunks){data.set(chunk,pos);pos+=chunk.byteLength;}
  try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));}catch{throw invalid();}
}
export function createHandler(env,fetcher=fetch){
  const allowed=new Set(String(env.ALLOWED_ORIGINS||"").split(",").map(s=>s.trim()).filter(Boolean));
  const ready=env.ENABLED==="true"&&env.SUPABASE_URL&&env.SERVICE_ROLE_KEY&&env.TURNSTILE_SECRET&&env.RATE_PEPPER&&allowed.size>0;
  const headers=origin=>({
    ...(allowed.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),
    "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey",
    "Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin","Referrer-Policy":"no-referrer"
  });
  const json=(origin,status,body)=>new Response(JSON.stringify(body),{status,headers:headers(origin)});
  async function rpc(name,params){
    let res;try{res=await fetcher(env.SUPABASE_URL.replace(/\/$/,"")+"/rest/v1/rpc/"+name,{
      method:"POST",headers:{"Content-Type":"application/json",apikey:env.SERVICE_ROLE_KEY,"Authorization":"Bearer "+env.SERVICE_ROLE_KEY},
      body:JSON.stringify(params),signal:AbortSignal.timeout(10000)
    });}catch{throw new HttpError(503,"DCC request service is temporarily unavailable. Please try again.");}
    const body=await res.json().catch(()=>null);
    if(!res.ok){
      if(res.status===400||res.status===409||res.status===422)throw new HttpError(400,"The request information or access code is invalid, or the request has changed. Refresh its status and try again.");
      throw new HttpError(503,"DCC request service is temporarily unavailable. Please try again.");
    }
    return body;
  }
  let hmacKey;
  async function bucketHash(value){
    hmacKey??=crypto.subtle.importKey("raw",new TextEncoder().encode(env.RATE_PEPPER),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const bytes=await crypto.subtle.sign("HMAC",await hmacKey,new TextEncoder().encode(value));
    return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");
  }
  async function checkChallenge(origin,v){
    let result;
    try{
      const res=await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
        method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
        body:new URLSearchParams({secret:env.TURNSTILE_SECRET,response:v.challenge}),signal:AbortSignal.timeout(10000)
      });
      if(!res.ok)throw Error("Challenge verification unavailable");
      result=await res.json();
    }catch{throw new HttpError(503,"Security verification is temporarily unavailable. Please try again.");}
    if(result?.success!==true||result.hostname!==new URL(origin).hostname||result.action!=="dcc_zoom_"+v.action)
      throw new HttpError(400,"Security verification failed or expired. Please verify again.");
  }
  return async req=>{
    const origin=req.headers.get("origin")||"";
    try{
      // Origin filtering is defense in depth, not a substitute for CAPTCHA,
      // throttling, or the unguessable return token.
      if(!allowed.has(origin))return json(origin,403,{ok:false,error:"Request origin is not allowed."});
      if(!ready)return json(origin,503,{ok:false,error:"Live employee requests are not enabled."});
      if(req.method==="OPTIONS")return new Response(null,{status:204,headers:headers(origin)});
      if(req.method!=="POST")return json(origin,405,{ok:false,error:"POST required."});
      const operation=validate(await readJson(req));
      await checkChallenge(origin,operation);
      // Both global and per-contact/request throttles are durable in PostgreSQL.
      if(await rpc("dcc_letter_public_rate_check",{p_bucket:await bucketHash("zoom:global"),p_limit:120,p_window_seconds:600})!==true
        || await rpc("dcc_letter_public_rate_check",{p_bucket:await bucketHash("zoom:"+operation.bucket),p_limit:6,p_window_seconds:600})!==true)
        throw new HttpError(429,"Too many requests. Please wait and try again.");
      const name={submit:"dcc_zoom_submit",status:"dcc_zoom_status",resubmit:"dcc_zoom_resubmit"}[operation.action];
      const record=await rpc(name,operation.params);
      if(!record||record.id!==operation.params.p_id||!record.payload||!Number.isInteger(record.version))throw new HttpError(503,"DCC could not confirm the request. Please retry.");
      return json(origin,200,{ok:true,record});
    }catch(err){
      const e=err instanceof HttpError?err:new HttpError(500,"DCC request service could not process the request.");
      return json(origin,e.status,{ok:false,error:e.message});
    }
  };
}

