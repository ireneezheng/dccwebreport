// Safety gate for candidate releases targeting main. Source request branch and
// staging repo may have demo/staging config; production must not inherit it.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const STAGING="https://srhtwwuqxqbcsmmoxnfz.supabase.co";
function parseConfig(source){const ctx=vm.createContext({window:{}});vm.runInContext(source,ctx,{timeout:1000});return ctx.window}
function validateRelease(baseSource,requestSource){
 const b=parseConfig(baseSource).DCC_CONFIG||{};
 assert.match(String(b.url||""),/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i,"Production Supabase URL is required");
 const url=b.url.replace(/\/$/,"");
 assert.notEqual(url,STAGING,"STOP: production points at the staging Supabase project");
 assert.match(String(b.publishableKey||""),/^sb_publishable_[A-Za-z0-9_-]+$/,"Only a browser publishable key is allowed");
 if(requestSource!=null){
  const r=parseConfig(requestSource).DCC_REQUESTS_CONFIG||{};
  assert.equal(String(r.approvedProjectUrl||"").replace(/\/$/,""),url,"Request API project must match production workspace");
  if(r.releasePending===true){
   assert.equal(r.mode,"disabled","Held production letter requests must be disabled");
   assert.equal(r.zoomMode,"disabled","Held production Zoom requests must be disabled");
   assert.ok(!r.serviceMode||r.serviceMode==="disabled","Held production service requests must be disabled");
   assert.equal(r.turnstileSiteKey,"","Release hold must not contain a Turnstile key");
   return;
  }
  assert.equal(r.mode,"live","Production letter requests must not use demo data");
  assert.equal(r.zoomMode,"live","Production Zoom requests must not use demo data");
  assert.ok(!r.serviceMode||["disabled","live"].includes(r.serviceMode),"Production service requests must be live or disabled");
  assert.ok(typeof r.turnstileSiteKey==="string"&&r.turnstileSiteKey.trim(),"Production Turnstile site key is required");
 }
}
if(require.main===module){
 validateRelease(fs.readFileSync("config.js","utf8"),fs.existsSync("request-config.js")?fs.readFileSync("request-config.js","utf8"):null);
 console.log("PASS: production configuration is live or explicitly held; never staging or demo");
}
module.exports={validateRelease};
