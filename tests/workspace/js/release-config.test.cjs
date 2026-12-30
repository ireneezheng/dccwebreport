const test=require("node:test"),assert=require("node:assert/strict"),{validateRelease}=require("./release-config.cjs");
const prod="https://test-production.supabase.co",stage="https://srhtwwuqxqbcsmmoxnfz.supabase.co";
const base=(url=prod,key="sb_publishable_synthetic")=>"window.DCC_CONFIG="+JSON.stringify({url,publishableKey:key});
const req=(mode="live",zoomMode="live",approvedProjectUrl=prod,turnstileSiteKey="synthetic-sitekey")=>"window.DCC_REQUESTS_CONFIG="+JSON.stringify({mode,zoomMode,approvedProjectUrl,turnstileSiteKey});
test("release guard accepts production-only config and existing legacy workspace",()=>{assert.doesNotThrow(()=>validateRelease(base(),req()));assert.doesNotThrow(()=>validateRelease(base(),null))});
test("release guard rejects the staging project, demo mode, wrong project, missing site key and secret key",()=>{
 for(const args of [[base(stage),req()],[base(),req("demo")],[base(),req("live","demo")],[base(),req("live","live",stage)],[base(),req("live","live",prod,"")],[base(prod,"sb_secret_forbidden"),req()]])assert.throws(()=>validateRelease(...args))
});

test("an explicitly held release disables both services and rejects partial activation",()=>{
 const hold=(over={})=>"window.DCC_REQUESTS_CONFIG="+JSON.stringify({mode:"disabled",zoomMode:"disabled",releasePending:true,approvedProjectUrl:prod,turnstileSiteKey:"",...over});
 assert.doesNotThrow(()=>validateRelease(base(),hold()));
 for(const over of [{mode:"demo"},{zoomMode:"live"},{releasePending:false},{approvedProjectUrl:stage},{turnstileSiteKey:"unapproved"}])assert.throws(()=>validateRelease(base(),hold(over)));
});
