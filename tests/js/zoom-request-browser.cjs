const {chromium}=require("playwright"),http=require("node:http"),fs=require("node:fs/promises"),path=require("node:path"),assert=require("node:assert/strict");
const root=process.cwd(),mime={".html":"text/html",".js":"application/javascript",".css":"text/css"};
(async()=>{
 const server=http.createServer(async(req,res)=>{const file=path.resolve(root,"."+new URL(req.url,"http://localhost").pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}try{res.setHeader("Content-Type",mime[path.extname(file)]||"application/octet-stream");res.end(await fs.readFile(file))}catch{res.writeHead(404).end()}});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));const base="http://127.0.0.1:"+server.address().port+"/";
 const b=await chromium.launch({headless:true,...(process.env.DCC_TEST_CHROMIUM?{executablePath:process.env.DCC_TEST_CHROMIUM}:{})});
 try{
  const ctx=await b.newContext();await ctx.route("**/*",route=>route.request().url().startsWith(base)?route.continue():route.abort());
  await ctx.route("**/request-config.js",r=>r.fulfill({contentType:"application/javascript",body:"window.DCC_REQUESTS_CONFIG={mode:\"demo\",zoomMode:\"demo\"};"}));
  const employee=await ctx.newPage(),admin=await ctx.newPage();
  await employee.goto(base+"request.html");
  const requestType=employee.getByRole("combobox",{name:"Request Type",exact:true});
  assert.deepEqual(await requestType.locator("option").evaluateAll(options=>options.map(o=>o.value)),["letter","zoom"]);
  await requestType.selectOption("zoom");await employee.waitForURL("**/request-zoom.html");
  assert.equal(await requestType.inputValue(),"zoom");
  await employee.getByLabel("Requester").fill("Demo Irene");await employee.getByLabel("Department").fill("Technical");await employee.getByLabel("Meeting title").fill("QA overlapping meeting");
  await employee.getByLabel("Start time").fill("09:30");await employee.getByLabel("End time").fill("10:30");
  await employee.getByLabel("Participants").fill("Synthetic team");await employee.getByLabel("Translator required").selectOption("Yes");await employee.getByLabel("Recording required").selectOption("No");
  await employee.getByRole("button",{name:"Submit demo request"}).click();
  await employee.getByRole("heading",{name:"QA overlapping meeting"}).waitFor();
  await admin.goto(base+"request-zoom-admin.html");
  await admin.getByRole("button",{name:/QA overlapping meeting/}).click();await admin.getByText("Schedule conflict (preview)",{exact:true}).waitFor();
  assert.equal(await admin.getByRole("button",{name:"Approve",exact:true}).isDisabled(),true);
  await admin.getByRole("button",{name:"Request revision",exact:true}).click();await admin.getByRole("dialog").getByLabel("Reason").fill("Choose a later time");
  await admin.getByRole("dialog").getByRole("button",{name:"Request revision"}).click();
  await employee.getByRole("button",{name:"Edit and resubmit"}).waitFor();await employee.getByRole("button",{name:"Edit and resubmit"}).click();
  await employee.getByLabel("Start time").fill("12:00");await employee.getByLabel("End time").fill("13:00");await employee.getByRole("button",{name:"Resubmit demo request"}).click();
  await admin.getByRole("button",{name:"Approve",exact:true}).waitFor();
  await admin.getByRole("button",{name:"Approve",exact:true}).click();await admin.getByRole("dialog").getByRole("button",{name:"Approve meeting"}).click();
  await admin.getByText("Meeting approved (demo)",{exact:true}).waitFor();
  assert.match(await admin.getByLabel("Demo reply draft").inputValue(),/Recording: No/);
  await admin.getByRole("button",{name:"Cancel request"}).click();await admin.getByRole("dialog").getByLabel("Reason").fill("Demo cancellation");await admin.getByRole("dialog").getByRole("button",{name:"Cancel meeting request"}).click();
  await employee.getByText("Demo cancellation",{exact:true}).waitFor();
  assert.equal(await employee.evaluate(()=>localStorage.getItem("dcc-request-ui-preview-v2")),null);
  await employee.setViewportSize({width:390,height:844});await employee.getByRole("tab",{name:"New request"}).click();assert.ok(await employee.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // Integration: tab switch inside the signed-in workspace preserves both isolated modules.
  const workspace=await ctx.newPage();
  await workspace.route("**/collab.js",route=>route.fulfill({contentType:"application/javascript",body:`window.DCCCloud={getUser:()=>({id:"demo-admin"}),getName:()=>"Demo admin",isReady:()=>true,getMembers:()=>[],setEditing:()=>{},start:async cb=>{cb.onData({documents:[],activities:[]});cb.onStatus({state:"ready",user:{id:"demo-admin"},displayName:"Demo admin",online:[]})}};`}));
  await workspace.route("**/request-config.js",route=>route.fulfill({contentType:"application/javascript",body:'window.DCC_REQUESTS_CONFIG={mode:"demo"};'}));
  await workspace.goto(base+"index.html");await workspace.getByRole("button",{name:"Requests",exact:true}).click();
  await workspace.getByRole("tab",{name:"Zoom meetings Preview"}).click();await workspace.getByRole("heading",{name:"Meeting request queue"}).waitFor();
  await workspace.getByRole("tab",{name:"Letter numbers"}).click();await workspace.getByRole("heading",{name:"Request queue",exact:true}).waitFor();
  await ctx.close();console.log("PASS: Zoom public/admin preview, conflict, revision, approval, cancellation, mobile and isolated Requests navigation");
 }finally{await b.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)});
