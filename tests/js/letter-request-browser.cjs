// Browser smoke tests. All "live" network calls are mocked; no real Supabase or
// challenge provider is contacted. Run from repo root with Playwright installed.
const {chromium}=require("playwright");
const http=require("node:http"), fs=require("node:fs/promises"), path=require("node:path"), assert=require("node:assert/strict");
const root=process.cwd(),ID="11111111-1111-1111-1111-111111111111",TOKEN="a".repeat(64);
const mime={".html":"text/html",".js":"application/javascript",".css":"text/css",".json":"application/json"};
(async()=>{
 const server=http.createServer(async(req,res)=>{
  const file=path.resolve(root,"."+new URL(req.url,"http://127.0.0.1").pathname);
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  try{res.setHeader("Content-Type",mime[path.extname(file)]||"application/octet-stream");res.end(await fs.readFile(file))}
  catch{res.writeHead(404).end()}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));const base="http://127.0.0.1:"+server.address().port+"/";
 const browser=await chromium.launch({headless:true});
 try{
  const demo=await browser.newContext({viewport:{width:1280,height:900}});
  await demo.route("**/request-config.js",r=>r.fulfill({contentType:"application/javascript",body:"window.DCC_REQUESTS_CONFIG={mode:\"demo\",zoomMode:\"demo\"};"}));
  const dp=await demo.newPage(),da=await demo.newPage();
  await dp.clock.setFixedTime(new Date("2026-11-29T07:00:00Z"));await da.clock.setFixedTime(new Date("2026-11-29T07:00:00Z"));
  await dp.goto(base+"request.html");await da.goto(base+"request-admin.html");
  assert.equal(await dp.getByRole("tab",{name:"Return a number",exact:true}).count(),0);
  assert.equal(await dp.getByRole("tablist",{name:"Request type",exact:true}).count(),0);
  await dp.locator("#req-submit").waitFor();
  assert.doesNotMatch(await dp.locator(".req-public-intro").innerText(),/return/i);
  const fill=async(page,subject,name="Mock employee")=>{
   await page.getByLabel("Full name").fill(name);
   await page.getByLabel("Department").fill("Maintenance");
   await page.getByLabel("Letter type").selectOption("Outgoing letter");
   await page.getByLabel("Subject").fill(subject);
   await page.getByLabel("Letter date").fill("2026-12-29");
   await page.getByLabel("WhatsApp number").fill("081200000000");
   await page.getByRole("button",{name:"Submit request",exact:true}).click();
   await page.getByRole("heading",{name:"Request submitted"}).waitFor();
   const requester=page.locator(".req-ticket-requester");
   assert.equal(await requester.locator("strong").innerText(),name.trim());
   assert.equal(await requester.locator("strong *").count(),0);
   assert.ok(await page.locator(".req-ticket").innerText().then(s=>s.includes("REQUEST ID")));
  };
  await fill(dp,"Demo browser check");
  await da.getByRole("button",{name:/Demo browser check/}).click();
  await da.getByRole("button",{name:"Approve & reserve"}).click();
  await da.getByLabel("Letter code").fill("gov");
  await da.getByRole("button",{name:"Reserve number",exact:true}).click();
  assert.equal(await da.locator(".req-number-box strong").innerText(),"DEMO-SLK-KTG1-GEN-ST-LTR-GOV-2026-XI-5");
  const demoReturn=await da.getByRole("link",{name:/Return form/}).getAttribute("href");
  await dp.goto(demoReturn);await dp.getByLabel("Reason for returning the number").fill("Cancelled");
  await dp.getByRole("checkbox").check();await dp.getByRole("button",{name:"Submit return request"}).click();
  await dp.getByRole("heading",{name:"Return requested",exact:true}).waitFor();
  await da.getByRole("button",{name:"Mark obsolete"}).click();
  await da.getByRole("checkbox").check();await da.getByRole("dialog").getByRole("button",{name:"Mark obsolete",exact:true}).click();
  assert.match(await da.locator(".req-number-box").innerText(),/obsolete and cannot be reused/);
  assert.equal(await da.getByLabel("Filter by status").locator("option").filter({hasText:"Available"}).count(),0);
  assert.equal(await da.locator(".req-detail .req-pill").innerText(),"Obsolete");
  // Obsolete sequence is not reused across months and categories.
  await dp.clock.setFixedTime(new Date("2026-12-29T07:00:00Z"));await da.clock.setFixedTime(new Date("2026-12-29T07:00:00Z"));
  await dp.goto(base+"request.html");await fill(dp,"New December request","Another employee");
  await da.getByRole("button",{name:/New December request/}).click();
  await da.getByRole("button",{name:"Approve & reserve"}).click();
  await da.getByLabel("Letter code").fill("GEN");
  await da.getByRole("button",{name:"Reserve number",exact:true}).click();
  assert.equal(await da.locator(".req-number-box strong").innerText(),"DEMO-SLK-KTG1-GEN-ST-LTR-GEN-2026-XII-6");
  await da.getByRole("button",{name:/Demo browser check/}).click();
  assert.equal(await da.locator(".req-number-box strong").innerText(),"DEMO-SLK-KTG1-GEN-ST-LTR-GOV-2026-XI-5");
  await dp.setViewportSize({width:390,height:844});await dp.goto(base+"request.html");
  assert.ok(await dp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await demo.close();console.log("PASS: demo employee/admin browser workflow and mobile width");
  const calls=[],live=await browser.newContext({viewport:{width:1280,height:900}});let blockChallengeOnce=true;
  await live.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.origin===new URL(base).origin){
    if(url.pathname==="/config.js")return route.fulfill({contentType:"application/javascript",body:'window.DCC_CONFIG={url:"https://test.supabase.co",publishableKey:"sb_publishable_test"};'});
    if(url.pathname==="/request-config.js")return route.fulfill({contentType:"application/javascript",body:'window.DCC_REQUESTS_CONFIG={mode:"live",approvedProjectUrl:"https://test.supabase.co",turnstileSiteKey:"mock"};'});
    return route.continue();
   }
   if(url.hostname==="challenges.cloudflare.com"){
    if(blockChallengeOnce){blockChallengeOnce=false;return route.abort()}
    const onload=url.searchParams.get("onload");
    assert.match(onload||"",/^dccTurnstileLoaded\d+$/);
    // Model Cloudflare's bootstrap: DOM script load precedes API readiness.
    // Calling ready() or render() before the provider callback must fail.
    return route.fulfill({contentType:"application/javascript",body:`window.turnstile={ready:()=>{throw Error("ready called before API initialization")},render:()=>{throw Error("render called before API initialization")}};setTimeout(()=>{window.turnstile={render:(el,cfg)=>{setTimeout(()=>cfg.callback("mock-challenge"),0);return "widget"},remove:()=>{},reset:()=>{}};window[${JSON.stringify(onload)}]()},200);`});
   }
   if(url.hostname==="test.supabase.co"&&url.pathname.endsWith("/dcc-letter-request")){
    const cors={"Access-Control-Allow-Origin":new URL(base).origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
    calls.push(route.request().postDataJSON());return route.fulfill({json:{ok:true,id:ID},headers:cors});
   }
   return route.abort();
  });
  const lp=await live.newPage();await lp.goto(base+"request.html");
  assert.equal(await lp.getByRole("tab",{name:"Return a number",exact:true}).count(),0);
  await lp.locator("#req-submit").waitFor();
  await lp.getByRole("button",{name:"Retry security verification"}).waitFor();
  await lp.getByLabel("Subject").fill("Preserved test data");
  assert.equal(await lp.getByRole("button",{name:"Submit request",exact:true}).isDisabled(),true);
  await lp.getByRole("button",{name:"Retry security verification"}).click();
  await lp.waitForFunction(()=>!document.querySelector('#req-submit button[type="submit"]').disabled);
  assert.equal(await lp.getByLabel("Subject").inputValue(),"Preserved test data");
  await fill(lp,"Live mock","Mock <b>employee</b>");
  assert.ok(await lp.locator(".req-ticket").innerText().then(s=>s.includes(ID)));
  await lp.getByRole("button",{name:"Back to request form"}).click();
  assert.equal(await lp.locator("[data-req-tab]").count(),0);
  assert.equal(await lp.getByLabel("Full name").inputValue(),"");
  assert.equal(await lp.locator(".req-ticket-requester").count(),0);
  assert.equal(calls[0].action,"submit");assert.match(calls[0].requestKey,/^[0-9a-f-]{36}$/);
  assert.equal(await lp.evaluate(()=>localStorage.getItem("dcc-request-ui-preview-v2")),null);
  await lp.goto(base+"request.html#return="+ID+"&token="+TOKEN);
  await lp.waitForFunction(()=>location.hash==="");
  assert.equal(new URL(lp.url()).hash,"");
  await lp.getByLabel("Reason for returning the number").fill("Mock return");await lp.getByRole("checkbox").check();
  await lp.getByRole("button",{name:"Submit return request"}).click();await lp.getByRole("heading",{name:"Return requested",exact:true}).waitFor();
  assert.equal(await lp.locator(".req-ticket-requester").count(),0);
  assert.equal(calls[1].action,"return");assert.equal(calls[1].payload.token,TOKEN);
  const la=await live.newPage();await la.goto(base+"request-admin.html");await la.getByRole("heading",{name:"Sign in to DCC"}).waitFor();
  // Simulate the existing authenticated DCC session with an in-memory RPC server.
  await la.evaluate(({id,token})=>{
   let row={id,requester_name:"Mock employee",department:"Maintenance",letter_type:"Outgoing letter",subject:"Mock live queue",letter_date:"2026-12-29",status:"Pending Approval",whatsapp:"6281200000000",created_at:"2026-12-29T00:00:00Z"};
   const client={rpc:async(name,args)=>{
    if(name==="dcc_letter_admin_queue")return {data:[row]};
    if(name==="dcc_letter_admin_detail")return {data:{...row,return_token:row.status==="Reserved"?token:null,mdl_record_id:row.status==="Issued"?"letter-request-"+id:null,history:[]}};
    if(name==="dcc_letter_reserve"){if(args.p_letter_code!=="GOV")return {error:{message:"Letter code missing"}};row={...row,status:"Reserved",letter_number:"TEST-SLK-KTG1-GEN-ST-LTR-GOV-2026-XII-1",letter_code:"GOV"};return {data:[{request_id:id}]}};
    if(name==="dcc_letter_issue"){if(args.p_confirm_used!==true)return {error:{message:"Confirmation required"}};row={...row,status:"Issued"};return {data:null}};
    return {error:{message:"Unexpected RPC"}};
   }};
   window.DCCCloud={getUser:()=>({id:"mock-admin"}),isReady:()=>true,getRequestClient:()=>client};
   window.DCCRequests.mountAdmin(document.querySelector("#request-admin-root"));
  },{id:ID,token:TOKEN});
  await la.getByRole("button",{name:"Approve & reserve"}).click();await la.getByLabel("Letter code").fill("GOV");await la.getByRole("button",{name:"Reserve number",exact:true}).click();
  await la.getByRole("link",{name:/Return form/}).waitFor();
  assert.equal(await la.locator(".req-number-box strong").innerText(),"TEST-SLK-KTG1-GEN-ST-LTR-GOV-2026-XII-1");
  assert.match(await la.locator("#req-msg").inputValue(),new RegExp("token="+TOKEN));
  assert.equal(await la.evaluate(()=>localStorage.getItem("dcc-request-ui-preview-v2")),null);
  await la.getByRole("button",{name:"Mark as issued",exact:true}).click();
  await la.getByRole("dialog").getByRole("checkbox").check();
  await la.getByRole("dialog").getByRole("button",{name:"Mark as issued",exact:true}).click();
  await la.getByRole("button",{name:"View in Document Register",exact:false}).waitFor();
  assert.match(await la.locator(".req-number-box").innerText(),/recorded in Document Register/);
  await la.evaluate(()=>{window.addEventListener("dcc-open-document",e=>{document.body.dataset.testMdlNumber=e.detail.docNo},{once:true})});
  await la.getByRole("button",{name:"View in Document Register",exact:false}).click();
  assert.equal(await la.locator("body").getAttribute("data-test-mdl-number"),"TEST-SLK-KTG1-GEN-ST-LTR-GOV-2026-XII-1");
  // An authorization failure must never populate the demo queue.
  await la.evaluate(()=>{
   window.DCCCloud={getUser:()=>({id:"mock-member"}),isReady:()=>true,getRequestClient:()=>({rpc:async()=>({error:{message:"Letter request administrator access required"}})})};
   window.DCCRequests.mountAdmin(document.querySelector("#request-admin-root"));
  });
  await la.getByRole("heading",{name:"Unable to load live requests"}).waitFor();
  assert.equal(await la.locator(".req-list-item").count(),0);
  await live.close();console.log("PASS: requester name in demo and live submission receipts, safe escaping, cleared on back, protected return and admin flow (mocked backend)");
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)});
