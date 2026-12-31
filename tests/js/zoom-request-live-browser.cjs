const {chromium}=require("playwright"),http=require("node:http"),fs=require("node:fs/promises"),path=require("node:path"),assert=require("node:assert/strict");
const root=process.cwd(),mime={".html":"text/html",".js":"application/javascript",".css":"text/css"};
(async()=>{
 const server=http.createServer(async(req,res)=>{const f=path.resolve(root,"."+new URL(req.url,"http://localhost").pathname);if(!f.startsWith(root+path.sep))return res.writeHead(403).end();try{res.setHeader("Content-Type",mime[path.extname(f)]||"application/octet-stream");res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));const base="http://127.0.0.1:"+server.address().port+"/";
 const browser=await chromium.launch({headless:true,...(process.env.DCC_TEST_CHROMIUM?{executablePath:process.env.DCC_TEST_CHROMIUM}:{})});
 const rows=new Map(),tokens=new Map(),accounts=[{id:"a",label:"Zoom Account 1",active:true},{id:"b",label:"Zoom Account 2",active:false}],actions=[];
 const now=()=>new Date().toISOString(),event=(event,actor_name,detail="")=>({event,actor_name,detail,occurred_at:now()});
 const mockCloud='window.DCCCloud={getUser:()=>({id:"qa-admin"}),getName:()=>"QA Admin",isReady:()=>true,getMembers:()=>[],setEditing:()=>{},getRequestClient:()=>({rpc:async(name,params)=>{const r=await fetch("/mock-rpc",{method:"POST",body:JSON.stringify({name,params})});return r.json()}}),start:async cb=>{cb.onData({documents:[],activities:[]});cb.onStatus({state:"ready",user:{id:"qa-admin"},displayName:"QA Admin",online:[]})}};';
 async function setup(ctx){
  await ctx.route("**/*",async route=>{
   const url=route.request().url(),reply=(body)=>route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
   if(url.includes("challenges.cloudflare.com/turnstile/")){const n=new URL(url).searchParams.get("onload");return route.fulfill({contentType:"application/javascript",body:'window.turnstile={render:(el,opts)=>{el.textContent="Security verified (test)";queueMicrotask(()=>opts.callback("challenge:"+opts.action));return 1},remove:()=>{},reset:()=>{}};window['+JSON.stringify(n)+']();'})}
   if(url.includes("test.supabase.co/functions/v1/dcc-zoom-request")){
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"content-type, apikey","Access-Control-Allow-Methods":"POST, OPTIONS"}});
    const b=route.request().postDataJSON(),{id,token,...p}=b.payload;actions.push(b.action);assert.equal(Object.hasOwn(p,"whatsapp"),false);assert.equal(b.challenge,"challenge:dcc_zoom_"+b.action);
    let r=rows.get(id);
    if(b.action==="submit"){assert.match(token,/^[a-f0-9]{64}$/);r={id,payload:p,status:"Pending Review",version:1,created_at:now(),updated_at:now(),history:[event("Submitted",p.name)]};rows.set(id,r);tokens.set(id,token)}
    else{assert.equal(tokens.get(id),token);assert.ok(r);if(b.action==="resubmit"){assert.equal(r.status,"Revision Requested");assert.equal(p.version,r.version);delete p.version;r.payload=p;r.status="Pending Review";r.reason="";r.version++;r.history.push(event("Resubmitted",p.name))}}
    return route.fulfill({contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({ok:true,record:r})});
   }
   if(!url.startsWith(base))return route.abort();
   if(url.includes("/config.js"))return route.fulfill({contentType:"application/javascript",body:'window.DCC_CONFIG={url:"https://test.supabase.co",publishableKey:"sb_publishable_test"};'});
   if(url.includes("/request-config.js"))return route.fulfill({contentType:"application/javascript",body:'window.DCC_REQUESTS_CONFIG={mode:"live",zoomMode:"live",approvedProjectUrl:"https://test.supabase.co",turnstileSiteKey:"test"};'});
   if(url.includes("/collab.js"))return route.fulfill({contentType:"application/javascript",body:mockCloud});
   if(url.endsWith("/mock-rpc")){const {name,params:p}=route.request().postDataJSON();let data=null;if(name==="dcc_letter_admin_queue")data=[];else if(name==="dcc_zoom_admin_queue")data=[...rows.values()];else if(name==="dcc_zoom_accounts_list")data=accounts;else if(name==="dcc_zoom_admin_detail")data=rows.get(p.p_id);else if(name==="dcc_zoom_account_save"){const a=accounts.find(a=>a.id===p.p_id);Object.assign(a,{label:p.p_label,active:p.p_active});data=a}else if(name==="dcc_zoom_save_manual_meeting"){const r=rows.get(p.p_id);assert.equal(p.p_version,r.version);assert.equal(r.status,"Approved");r.manual_meeting={join_url:p.p_join_url,meeting_id:p.p_meeting_id,passcode:p.p_passcode,updated_at:now()};r.version++;r.history.push(event("Zoom invitation saved","QA Admin"));data=r}else if(name==="dcc_zoom_admin_revise_schedule"){const r=rows.get(p.p_id);assert.equal(p.p_version,r.version);assert.equal(r.status,"Revision Requested");r.payload.date=p.p_date;r.payload.start=p.p_start;r.payload.end=p.p_end;r.status="Pending Review";r.reason="";r.version++;r.history.push(event("Schedule revised","QA Admin",p.p_reason));data=r}else if(name==="dcc_zoom_admin_action"){const r=rows.get(p.p_id);assert.equal(p.p_version,r.version);r.status=p.p_action==="revise"?"Revision Requested":p.p_action==="approve"?"Approved":"Cancelled";r.reason=p.p_reason;r.version++;if(r.status==="Approved"){r.account_id="a";r.assigned_label=accounts[0].label}r.history.push(event(r.status,"QA Admin",r.reason));data=r}else throw Error(name);return reply({data,error:null})}
   return route.continue();
  })
 }
 try{
  const employeeCtx=await browser.newContext(),adminCtx=await browser.newContext();await setup(employeeCtx);await setup(adminCtx);
  const employee=await employeeCtx.newPage(),admin=await adminCtx.newPage();
  await employee.goto(base+"request-zoom.html");await employee.getByLabel("Requester").fill("QA Irene");await employee.getByLabel("Department").fill("Technical");await employee.getByLabel("Meeting title").fill("Staging Zoom request");
  await employee.getByLabel("Start time").fill("09:00");await employee.getByLabel("End time").fill("10:00");await employee.getByLabel("Participants").fill("QA team");await employee.getByLabel("Translator required").selectOption("Yes");await employee.getByLabel("Recording required").selectOption("No");assert.equal(await employee.getByLabel("WhatsApp number").count(),0);
  await employee.getByRole("button",{name:"Submit request",exact:true}).click();await employee.getByRole("heading",{name:"Staging Zoom request"}).waitFor();
  await employee.getByText("Request received",{exact:true}).waitFor();
  assert.equal(await employee.locator("#zoom-private-link").count(),0);
  assert.equal(await employee.getByText("Private status link",{exact:true}).count(),0);
  assert.equal(await employee.evaluate(()=>localStorage.getItem("dcc-zoom-request-demo-v1")),null);
  assert.equal(new URL(employee.url()).hash,"");
  await admin.goto(base+"index.html");await admin.getByRole("button",{name:"Requests",exact:true}).click();await admin.getByRole("tab",{name:"Zoom meetings",exact:true}).click();
  await admin.getByRole("button",{name:/Staging Zoom request/}).click();await admin.getByRole("button",{name:"Request revision",exact:true}).click();
  await admin.getByRole("dialog").getByLabel("Reason").fill("Please change time");await admin.getByRole("dialog").getByRole("button",{name:"Request revision"}).click();await admin.getByText("Please change time",{exact:true}).first().waitFor();
  // Admin coordinates via WhatsApp and updates the agreed schedule; no employee link.
  assert.match(await admin.getByLabel("WhatsApp reply draft").inputValue(),/contact DCC on WhatsApp/);
  await admin.getByRole("button",{name:"Edit schedule",exact:true}).click();
  const dialog=admin.getByRole("dialog");
  await dialog.getByLabel("Start time").fill("11:00");await dialog.getByLabel("End time").fill("12:00");
  await dialog.getByLabel("Reason").fill("Agreed via WhatsApp");await dialog.getByRole("button",{name:"Save revised schedule"}).click();
  await admin.getByText("Agreed via WhatsApp",{exact:false}).first().waitFor();
  await admin.getByRole("button",{name:"Refresh",exact:true}).click();await admin.getByRole("button",{name:"Approve",exact:true}).click();await admin.getByRole("dialog").getByRole("button",{name:"Approve meeting"}).click();await admin.getByText("Allocated in DCC. Create the meeting manually in this Zoom account, then paste the invitation below.",{exact:true}).waitFor();
  assert.match(await admin.getByLabel("WhatsApp reply draft").inputValue(),/DCC will provide the meeting link separately/);
  const join="https://us06web.zoom.us/j/12345678901?pwd=TEST_ONLY";
  await admin.getByLabel("Paste Zoom invitation or join link").fill("Join Zoom Meeting\n"+join+"\nMeeting ID: 123 4567 8901\nPasscode: test-pass");
  await admin.getByRole("button",{name:"Save Zoom invitation",exact:true}).click();
  await admin.getByText("Invitation saved",{exact:true}).waitFor();
  const message=await admin.getByLabel("WhatsApp reply draft").inputValue();assert.ok(message.includes(join));assert.ok(message.includes("Meeting ID: 12345678901"));assert.ok(message.includes("Passcode: test-pass"));
  await admin.getByRole("button",{name:"Zoom Account Management"}).click();const secondAccount=admin.locator('[data-account-id="b"]');await secondAccount.getByLabel("Availability").selectOption("true");await secondAccount.getByRole("button",{name:"Save account"}).click();await admin.getByText("Account settings saved.",{exact:true}).waitFor();assert.equal(accounts[1].active,true);
  await admin.getByRole("button",{name:"Back to requests"}).click();await admin.getByRole("button",{name:"Cancel request",exact:true}).click();await admin.getByRole("dialog").getByLabel("Reason").fill("Cancel in Zoom manually");await admin.getByRole("dialog").getByRole("button",{name:"Cancel meeting request"}).click();await admin.getByText("A Zoom invitation was saved previously. Cancel the actual meeting in Zoom manually.",{exact:true}).waitFor();assert.ok(!(await admin.getByLabel("WhatsApp reply draft").inputValue()).includes(join));
  assert.deepEqual(actions,["submit"]);await employeeCtx.close();await adminCtx.close();console.log("PASS: simple employee Zoom submission without link, admin schedule revision, approval, manual Zoom invitation, WhatsApp draft and account management (mocked gateway/RPC)");
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)});
