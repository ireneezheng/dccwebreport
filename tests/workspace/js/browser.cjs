// Browser regression tests against the actual account-app.js and HTML.
// All authentication/database calls are mocked; no real Supabase calls.
const {chromium}=require("playwright"),http=require("node:http"),fs=require("node:fs/promises"),path=require("node:path"),assert=require("node:assert/strict");
const root=process.cwd(),mime={".html":"text/html",".js":"application/javascript",".css":"text/css",".json":"application/json"};
const mock=String.raw`
(()=>{
 let user=null,handlers,seq=0;
 const meta={version:1,created_at:"2026-12-29T00:00:00Z",updated_at:"2026-12-29T00:00:00Z",creator_name:"qa_editor",editor_name:"qa_editor"};
 const d={documents:[
   {id:"seed-document",docNo:"QA-001",title:"Seed procedure",category:"SOP / Procedure",direction:"Internal",revision:"00",status:"Draft",registered:"2026-12-28",due:"2026-12-20",_meta:meta},
   {id:"old-document",docNo:"OLD-001",title:"November record",category:"Report",status:"Approved",registered:"2026-11-01",completed:"2026-11-03",_meta:meta}
 ],activities:[
   {id:"seed-activity",date:"2026-12-28",type:"Document Review",docNo:"QA-001",quantity:3,minutes:25,status:"Done",_meta:meta},
   {id:"seed-ongoing",date:"2026-12-29",type:"Document Registration",docNo:"QA-001",quantity:2,minutes:10,status:"Ongoing",_meta:meta},
   {id:"old-activity",date:"2026-11-29",type:"Document Review",quantity:7,minutes:70,status:"Done",_meta:meta}
 ]};
 const calls=[],audit={};window.__workspaceQA={data:d,calls};
 const emit=()=>handlers.onData(structuredClone(d));
 const state=(name)=>handlers.onStatus({state:name,user,displayName:user?"qa_editor":"",online:user?[{user_id:"qa",name:"qa_editor"}]:[]});
 const signIn=()=>{user={id:"qa"};emit();state("ready")};
 const arr=k=>k==="doc"?d.documents:d.activities;
 window.DCCCloud={
  getUser:()=>user,getName:()=>"qa_editor",isReady:()=>!!user,getRequestClient:()=>null,
  start:async h=>{handlers=h;state("signed_out")},
  signIn:async(u,p)=>{calls.push(["login",u]);if(u!=="qa_editor"||p!=="test-password")throw Error("Invalid username or password");signIn()},
  signInWithGoogle:async()=>{calls.push(["google"]);signIn()},
  signOut:async()=>{user=null;state("signed_out")},
  setEditing:id=>{calls.push(["editing",id])},
  save:async(k,rec,v)=>{
   calls.push(["save",k,rec,v]);const a=arr(k),old=a.find(x=>x.id===rec.id);
   if(old&&old._meta.version!==v)throw Error("This entry changed in another account.");
   const id=rec.id||"record-"+(++seq),next={...rec,id,_meta:{...meta,version:old?old._meta.version+1:1}};
   if(old)a[a.indexOf(old)]=next;else a.push(next);
   audit[id]=[{action:old?"UPDATE":"INSERT",actor_name:"qa_editor",before_value:old||null,after_value:next,occurred_at:meta.updated_at}];
   emit();return id
  },
  remove:async(k,id)=>{const a=arr(k);a.splice(a.findIndex(x=>x.id===id),1);emit()},
  history:async(id)=>audit[id]||[{action:"INSERT",actor_name:"qa_editor",occurred_at:meta.updated_at}],
  importBackup:async(x)=>{let saved=0,skipped=0;for(const [key,k] of [["documents","doc"],["activities","act"]])for(const record of x[key]){if(arr(k).some(r=>r.id===record.id)){skipped++;continue}arr(k).push({...record,_meta:meta});saved++;}emit();return {saved,skipped,errors:[]}},
  importMDL:async(records,commit)=>{
   calls.push(["mdl",commit,records]);const seen=new Set();
   const results=records.map((r,index)=>{
    const norm=r.docNo.trim().toLowerCase();
    if(seen.has(norm)||d.documents.some(x=>x.docNo.trim().toLowerCase()===norm))return {index,status:"duplicate",message:"Already registered"};
    seen.add(norm);if(commit){const id="mdl-"+(++seq),next={...r,id,importSource:"Excel/CSV",_meta:meta};d.documents.push(next);audit[id]=[{action:"INSERT",actor_name:"qa_editor",after_value:next,occurred_at:meta.updated_at}];}
    return {index,status:commit?"imported":"ready",message:commit?"Imported":"Ready"};
   });if(commit)emit();return results;
  },
  updateUsername:async()=>{},updatePassword:async()=>{},reconnect:async()=>state("ready")
 }
})();
`;
(async()=>{
 const server=http.createServer(async(req,res)=>{
  const file=path.resolve(root,"."+new URL(req.url,"http://127.0.0.1").pathname);
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
  try{res.setHeader("Content-Type",mime[path.extname(file)]||"application/octet-stream");res.end(await fs.readFile(file))}catch{res.writeHead(404).end()}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));const base="http://127.0.0.1:"+server.address().port+"/";
 const browser=await chromium.launch({headless:true,...(process.env.DCC_CHROMIUM_PATH?{executablePath:process.env.DCC_CHROMIUM_PATH}:{})});
 try{
  const ctx=await browser.newContext({acceptDownloads:true,viewport:{width:1365,height:900}});
  await ctx.route("**/*",r=>{
   const u=new URL(r.request().url());
   if(u.origin===new URL(base).origin){
    if(u.pathname==="/collab.js")return r.fulfill({contentType:"application/javascript",body:mock});
    if(u.pathname==="/supabase-loader.js")return r.fulfill({contentType:"application/javascript",body:""});
    return r.continue();
   }
   return r.fulfill({contentType:"application/javascript",body:""});
  });
  // Keep simulated demo tests independent of the production release config.
  await ctx.route("**/request-config.js",r=>r.fulfill({contentType:"application/javascript",body:"window.DCC_REQUESTS_CONFIG={mode:\"demo\",zoomMode:\"demo\"};"}));
  const held=await browser.newContext();
  await held.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==new URL(base).origin)return r.abort();if(u.pathname==="/collab.js")return r.fulfill({contentType:"application/javascript",body:mock});if(u.pathname==="/supabase-loader.js")return r.fulfill({contentType:"application/javascript",body:""});if(u.pathname==="/request-config.js")return r.fulfill({contentType:"application/javascript",body:'window.DCC_REQUESTS_CONFIG={mode:"disabled",zoomMode:"disabled",releasePending:true};'});return r.continue()});
  const hp=await held.newPage();await hp.goto(base+"index.html");await hp.getByRole("button",{name:"Continue with Google"}).click();await hp.getByRole("heading",{name:"Workspace overview"}).waitFor();
  assert.equal(await hp.locator('[data-page="requests"]').isVisible(),false);
  await hp.locator('[data-page="documents"]').click();assert.equal(await hp.getByRole("button",{name:"Import MDL",exact:true}).count(),0);
  await hp.getByRole("button",{name:"Data & Backup",exact:true}).click();assert.equal(await hp.getByRole("button",{name:"Import Excel / CSV",exact:true}).count(),0);
  for(const page of ["request.html","request-zoom.html","request-services.html","request-admin.html","request-zoom-admin.html"]){await hp.goto(base+page);await hp.getByRole("heading",{name:"Requests not available",exact:true}).waitFor();assert.equal(await hp.locator("form").count(),0);assert.equal(await hp.locator("#request-type").isVisible(),false)}
  await held.close();console.log("PASS: production release hold keeps request forms, request queues and MDL import inactive; existing workspace remains usable");
  const p=await ctx.newPage(),errors=[];p.on("pageerror",e=>errors.push(e.message));
  await p.clock.setFixedTime(new Date("2026-12-29T07:00:00Z"));
  await p.goto(base+"index.html");
  await p.getByRole("heading",{name:"Welcome back"}).waitFor();
  assert.equal(await p.locator('[data-page="documents"]').isDisabled(),true);
  await p.getByRole("button",{name:"Continue with Google"}).click();
  await p.getByRole("heading",{name:"Workspace overview"}).waitFor();
  await p.locator('[data-page="services"]').click();
  await p.locator("#service-filter").selectOption("mou");
  await p.getByRole("button",{name:"+ Add service record",exact:true}).click();
  const service=p.locator("#dialog");
  await service.locator('[name="docNo"]').fill("QA-MOU-001");
  await service.locator('[name="to"]').fill("QA partner");
  await service.locator('[name="title"]').fill("QA MOU");
  await service.locator('[name="owner"]').fill("QA Editor");
  await service.getByRole("button",{name:"Save document"}).click();
  await p.getByText("QA-MOU-001",{exact:true}).waitFor();
  await p.getByRole("row").filter({hasText:"QA-MOU-001"}).getByRole("button",{name:"Edit",exact:true}).click();
  await service.locator('[name="title"]').fill("QA MOU revised");
  await service.getByRole("button",{name:"Save document"}).click();
  await p.getByText("QA MOU revised",{exact:true}).waitFor();
  await p.locator('[data-page="monitoring"]').click();
  await p.getByRole("heading",{name:"Daily monitoring register"}).waitFor();
  assert.equal(await p.locator(".mdl-countrow").filter({hasText:"MOU"}).locator("b").innerText(),"1");
  // Remove the temporary synthetic record to avoid affecting existing assertions.
  await p.locator('[data-page="services"]').click();
  await p.getByRole("row").filter({hasText:"QA-MOU-001"}).getByRole("button",{name:"Edit",exact:true}).click();
  p.once("dialog",d=>d.accept());
  await service.getByRole("button",{name:"Delete",exact:true}).click();
  await p.getByText("QA-MOU-001",{exact:true}).waitFor({state:"detached"});
  await p.locator('[data-page="overview"]').click();
  await p.getByRole("button",{name:"Sign out"}).click();
  await p.getByRole("heading",{name:"Welcome back"}).waitFor();
  await p.getByLabel("Username").fill("qa_editor");await p.getByLabel("Password",{exact:true}).fill("wrong-password");
  await p.getByRole("button",{name:"Sign in",exact:true}).click();
  await p.locator("#toast").filter({hasText:"Invalid username or password"}).waitFor();
  await p.getByLabel("Password",{exact:true}).fill("test-password");await p.getByRole("button",{name:"Sign in",exact:true}).click();
  await p.getByRole("heading",{name:"Workspace overview"}).waitFor();
  const stat=async label=>p.locator(".stat").filter({hasText:label}).locator("strong").innerText();
  assert.equal(await stat("Registered documents"),"2");assert.equal(await stat("Overdue documents"),"1");
  await p.locator('[data-page="documents"]').click();
  await p.locator("#dcc-search").fill("QA-001");assert.equal(await p.locator("tbody tr").count(),1);
  await p.locator("#dcc-search").fill("");
  await p.locator("#dcc-filter").selectOption("Approved");assert.equal(await p.locator("tbody tr").count(),1);
  await p.locator("#dcc-filter").selectOption("");
  await p.getByRole("button",{name:"+ Add document",exact:true}).click();
  const dlg=p.locator("#dialog");await dlg.getByLabel("Document Number").fill(" qa-001 ");
  await dlg.getByLabel("Title",{exact:true}).fill("Duplicate");
  await dlg.getByRole("button",{name:"Save document"}).click();
  await dlg.locator("#edit-error").filter({hasText:"already registered"}).waitFor();
  await dlg.getByLabel("Document Number").fill("QA-002");await dlg.getByLabel("Title",{exact:true}).fill("<img src=x onerror=window.__qaXss=1>");
  await dlg.getByLabel("Registration Date").fill("2026-02-31");await dlg.getByRole("button",{name:"Save document"}).click();
  await dlg.locator("#edit-error").filter({hasText:"Invalid registered date"}).waitFor();
  await dlg.getByLabel("Registration Date").fill("29-12-2026");
  await dlg.locator('select[name="status"]').selectOption("Approved");await dlg.getByLabel("Completion Date").fill("29-12-2026");
  await dlg.getByRole("button",{name:"Save document"}).click();await dlg.waitFor({state:"hidden"});
  await p.getByRole("row").filter({hasText:"QA-002"}).waitFor();
  assert.equal(await p.evaluate(()=>window.__qaXss),undefined);
  const qaRow=p.getByRole("row").filter({hasText:"QA-002"});
  await qaRow.getByRole("button",{name:"Edit",exact:true}).click();await dlg.getByLabel("Title",{exact:true}).fill("Updated QA procedure");
  await dlg.getByRole("button",{name:"Save document"}).click();await dlg.waitFor({state:"hidden"});
  await qaRow.getByRole("button",{name:"History",exact:true}).click();
  await dlg.getByText("UPDATE · qa_editor",{exact:false}).waitFor();await dlg.locator('[data-action="close"]').click();
  const csvPromise=p.waitForEvent("download");await p.getByRole("button",{name:"Export CSV",exact:true}).click();
  const csv=await csvPromise;assert.equal(csv.suggestedFilename(),"DCC-Documents.csv");assert.match(await fs.readFile(await csv.path(),"utf8"),/QA-002/);
  console.log("PASS: browser login options, overview, search/filter, document validation, safe text, edit history and CSV download");

  await p.locator('[data-page="activities"]').click();
  await p.getByRole("button",{name:"+ Add activity",exact:true}).click();
  await dlg.getByLabel("Work Date").fill("29-12-2026");await dlg.locator('select[name="type"]').selectOption("Document Review");
  await dlg.getByLabel("Quantity",{exact:true}).fill("-1");await dlg.getByLabel("Duration (minutes)").fill("20");await dlg.getByRole("button",{name:"Save activity"}).click();
  await dlg.locator("#edit-error").filter({hasText:"non-negative"}).waitFor();
  await dlg.getByLabel("Quantity",{exact:true}).fill("4");await dlg.locator('select[name="status"]').selectOption("Ongoing");
  await dlg.getByRole("button",{name:"Save activity"}).click();await dlg.waitFor({state:"hidden"});
  await p.locator("#dcc-filter").selectOption("Ongoing");assert.equal(await p.locator("tbody tr").count(),2);
  await p.locator('[data-page="reports"]').click();
  assert.equal(await stat("Documents registered"),"2");assert.equal(await stat("Documents completed"),"1");
  assert.equal(await stat("Activity entries"),"3");assert.equal(await stat("Quantity incl. ongoing"),"9");assert.equal(await stat("Minutes logged"),"55");assert.equal(await stat("Ongoing entries"),"2");
  await p.getByRole("button",{name:"Yearly",exact:true}).click();assert.equal(await stat("Quantity incl. ongoing"),"16");
  await p.getByRole("button",{name:"Weekly",exact:true}).click();assert.match(await p.locator("#period-label").innerText(),/27-12-2026.*02-01-2027/);assert.equal(await stat("Quantity incl. ongoing"),"9");
  await p.getByRole("button",{name:"Previous period"}).click();assert.equal(await stat("Quantity incl. ongoing"),"0");
  await p.getByRole("button",{name:"Next period"}).click();assert.equal(await stat("Quantity incl. ongoing"),"9");
  await p.getByRole("button",{name:"Data & Backup",exact:true}).click();
  const backupPromise=p.waitForEvent("download");await dlg.getByRole("button",{name:"Download JSON backup"}).click();const backup=await backupPromise;
  const parsed=JSON.parse(await fs.readFile(await backup.path(),"utf8"));assert.equal(parsed.documents.length,3);assert.equal(parsed.activities.length,4);
  p.once("dialog",d=>d.accept());await p.locator("#backup-input").setInputFiles({name:"qa-import.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({documents:[{id:"seed-document",docNo:"QA-001"},{id:"imported",docNo:"QA-003",title:"Imported",registered:"2026-12-29",status:"Draft"}],activities:[]}))});
  await p.locator("#toast").filter({hasText:"Imported 1 records, skipped 1"}).waitFor();
  await p.locator('[data-page="documents"]').click();await p.getByRole("row").filter({hasText:"QA-003"}).waitFor();
  await p.getByRole("button",{name:"Import MDL",exact:true}).click();
  await dlg.locator("#mdl-file").setInputFiles({name:"qa-mdl.csv",mimeType:"text/csv",buffer:Buffer.from("Document Number,Title,Registered,Revision\nQA-001,Existing,29-12-2026,00\nQA-104,New import,29-12-2026,01\nQA-105,Invalid date,31-02-2026,00")});
  await dlg.getByRole("button",{name:"Preview & check duplicates"}).click();
  await dlg.getByText("1 ready",{exact:true}).waitFor();assert.match(await dlg.locator("#mdl-result").innerText(),/1 duplicates · 1 invalid/);
  assert.equal(await p.evaluate(()=>window.__workspaceQA.data.documents.some(d=>d.docNo==="QA-104")),false);
  await dlg.getByRole("button",{name:"Import 1 ready rows"}).click();await dlg.getByText("1 imported",{exact:true}).waitFor();
  await dlg.locator('[data-action="close"]').click();await p.getByRole("row").filter({hasText:"QA-104"}).getByRole("button",{name:"History",exact:true}).click();
  await dlg.getByText("Imported from Excel/CSV",{exact:true}).waitFor();await dlg.locator('[data-action="close"]').click();
  console.log("PASS: MDL CSV mapping, duplicate/invalid preview, explicit merge, audit history");
  await p.setViewportSize({width:390,height:844});
  // Register and monitoring actions must wrap; wide tables may scroll within
  // their own containers, but the document must not overflow horizontally.
  for(const mobilePage of ["documents","services","monitoring"]){
    await p.locator('[data-page="'+mobilePage+'"]').click();
    const viewport=await p.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
    assert.ok(viewport.scrollWidth<=viewport.width,mobilePage+" exceeds mobile viewport: "+JSON.stringify(viewport));
  }
  console.log("PASS: document register, DCC Services and Monitoring Status fit mobile viewport");
  await p.getByRole("button",{name:"Sign out"}).click();await p.getByRole("heading",{name:"Welcome back"}).waitFor();
  assert.equal(await p.locator('[data-page="reports"]').isDisabled(),true);assert.deepEqual(errors,[]);
  console.log("PASS: browser activity validation, weekly/monthly/yearly reports, backup/import, mobile layout and sign-out");

  const svc=await browser.newContext({viewport:{width:390,height:844}});
  const serviceApiMock=String.raw`
  (()=>{
    const row={id:"73000000-0000-0000-0000-000000000001",service_type:"mou",requester_name:"QA Employee",department:"DCC",status:"Pending Approval",version:1,fields:{title:"Service MOU QA",registered:"2026-12-29",to:"QA Partner"},history:[]};
    const fsAdmin={id:"73000000-0000-0000-0000-000000000013",service_type:"fs",requester_name:"QA Preparer",department:"",status:"Pending Approval",version:1,fields:{registered:"2027-01-02",title:"FS QA",owner:"QA Preparer"},history:[]};
    const ncrAdmin={id:"73000000-0000-0000-0000-000000000009",service_type:"ncr",requester_name:"QA Preparer",department:"",status:"Pending Approval",version:1,fields:{registered:"2027-01-02",title:"NCR QA Admin",owner:"QA Preparer"},history:[]};
    window.DCCServiceRequestAPI={
      mode:()=>"live",config:()=>({siteKey:"test"}),
      employee:async(action,p,token)=>{
        const ncr={id:"73000000-0000-0000-0000-000000000009",service_type:"ncr",fields:{registered:"2027-01-02",title:"NCR QA",owner:"QA Preparer",docNo:"Legacy internal number"}};
        if(action==="submit"){
          if(p.serviceType==="fs"){
            if(Object.keys(p.fields).sort().join(",")!=="owner,registered,title"||p.fields.title!=="FS QA"||p.fields.owner!=="QA Preparer"||"name" in p||"department" in p)throw Error("Incorrect FS employee fields");return {id:fsAdmin.id};
          }
          if(p.serviceType==="ncr"){
            if(Object.keys(p.fields).sort().join(",")!=="owner,registered,title"||p.fields.owner!=="QA Preparer"||p.fields.title!=="NCR QA"||p.fields.registered!=="2027-01-02"||"name" in p||"department" in p)throw Error("Incorrect NCR employee fields");
            return {id:ncr.id};
          }
          if(p.serviceType!=="mou"||p.fields.title!=="Service MOU QA")throw Error("Incorrect category or fields");return {id:row.id};
        }
        if(p.id===fsAdmin.id){
          if(action==="status")return {request:{...fsAdmin,status:"In Progress",document_number:"SLK-KTG1-FS-2027-001",version:2}};
          throw Error("Unexpected FS action");
        }
        if(p.id===ncr.id){
          if(action==="status"&&token==="f".repeat(64))return {request:{...ncr,status:"In Progress",document_number:"SLK-KTG1-ST-NCR-MNT-DFE-012027-0001",fields:{...ncr.fields,docNo:"SLK-KTG1-ST-NCR-MNT-DFE-012027-0001"},version:2}};
          if(action==="status")return {request:{...ncr,status:"Revision Requested",note:"Check subject",version:2}};
          if(Object.keys(p.fields).sort().join(",")!=="owner,registered,title")throw Error("Incorrect NCR revision fields");
          return {request:{...ncr,status:"Pending Approval",fields:{...ncr.fields,...p.fields},version:3}};
        }
        if(action==="status")return {request:{...row,status:"Revision Requested",note:"Add destination",version:2}};return {request:{...row,status:"Pending Approval",fields:p.fields,version:3}}
      },
      queue:async()=>[structuredClone(row),structuredClone(ncrAdmin),structuredClone(fsAdmin)],
      action:async(client,id,v,action,note,fields)=>{
        const target=id===ncrAdmin.id?ncrAdmin:id===fsAdmin.id?fsAdmin:row;
        if(v!==target.version)throw Error("Stale QA request");
        if(action==="accept"){
          target.status="In Progress";
          if(target===fsAdmin){if(fields!==null)throw Error("FS should not need codes");target.document_number="SLK-KTG1-FS-2027-001";target.fields.docNo=target.document_number;}
          if(target===ncrAdmin){
            if(fields?.departmentCode!=="MNT"||fields?.vendorCode!=="DFE")throw Error("NCR codes missing");
            target.document_number="SLK-KTG1-ST-NCR-MNT-DFE-012027-0001";target.fields.docNo=target.document_number;
          }
        }
        if(action==="complete"){
          if([ncrAdmin,fsAdmin].includes(target)&&fields.docNo!==target.document_number)throw Error("NCR assigned number missing");
          target.status="Completed";target.mdl_record_id="service-request-"+target.id;target.fields=fields;
          await window.DCCCloud.save("doc",{id:target.mdl_record_id,...fields,serviceType:target.service_type,serviceRequestId:target.id,status:"Approved"},null)
        }
        target.version++;return {id:target.id,status:target.status,mdl_record_id:target.mdl_record_id,document_number:target.document_number};
      }
    };
    window.turnstile={render:(host,opts)=>{opts.callback("mock-challenge");return 1},remove:()=>{}};
  })();`;
  await svc.route("**/*",r=>{
   const u=new URL(r.request().url());
   if(u.origin!==new URL(base).origin)return r.fulfill({contentType:"application/javascript",body:""});
   if(u.pathname==="/collab.js")return r.fulfill({contentType:"application/javascript",body:mock});
   if(u.pathname==="/supabase-loader.js")return r.fulfill({contentType:"application/javascript",body:""});
   if(u.pathname==="/request-config.js")return r.fulfill({contentType:"application/javascript",body:'window.DCC_REQUESTS_CONFIG={mode:"demo",zoomMode:"demo",serviceMode:"live"};'});
   if(u.pathname==="/service-request-api.js")return r.fulfill({contentType:"application/javascript",body:serviceApiMock});
   return r.continue();
  });
  const employee=await svc.newPage();await employee.goto(base+"request.html");
  const picker=employee.getByRole("combobox",{name:"Request Type",exact:true});
  const publicTypes=["letter","zoom","ncr","memo","mom","moc","mou","fs"];
  assert.deepEqual(await picker.locator("option").evaluateAll(options=>options.map(o=>o.value)),publicTypes);
  assert.equal(await picker.inputValue(),"letter");
  await picker.selectOption("zoom");await employee.waitForURL("**/request-zoom.html");
  assert.equal(await picker.inputValue(),"zoom");await employee.locator("#zoom-form").waitFor();
  const serviceDefs=require("../../../services.js").publicRequestDefs;
  for(const d of serviceDefs){
    await picker.selectOption(d.id);await employee.waitForURL("**/request-services.html?type="+d.id);
    await employee.getByRole("heading",{name:d.label,exact:true}).waitFor();
    assert.equal(await picker.inputValue(),d.id);
    assert.equal(await employee.locator('input[name="serviceType"]').inputValue(),d.id);
    assert.equal(await employee.locator('select[name="serviceType"]').count(),0);
    assert.equal(await employee.getByRole("button",{name:"New service request",exact:true}).count(),0);
    assert.equal(await employee.getByRole("button",{name:"Track / revise request",exact:true}).count(),0);
    assert.deepEqual(await employee.locator('input[name^="field-"]').evaluateAll(fields=>fields.map(f=>f.name)),(["ncr","fs"].includes(d.id)?["field-registered","field-title","field-owner"]:d.fields.map(f=>"field-"+f.key)));
    assert.equal(await employee.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
  for(const excluded of ["trans-out","trans-in","contract","letter-out"]){
    await employee.goto(base+"request-services.html?type="+excluded);
    await employee.getByRole("heading",{name:serviceDefs[0].label,exact:true}).waitFor();
    assert.equal(await picker.inputValue(),"ncr");
    assert.equal(await employee.locator('input[name="serviceType"]').inputValue(),"ncr");
    assert.deepEqual(await picker.locator("option").evaluateAll(options=>options.map(o=>o.value)),publicTypes);
  }
  await employee.goto(base+"request-services.html?type=ncr");
  await employee.getByRole("heading",{name:"Non-Conformance Report (NCR)",exact:true}).waitFor();
  assert.deepEqual(await employee.locator('[data-public="submit"] input[required]').evaluateAll(inputs=>inputs.map(f=>f.name)),["field-registered","field-title","field-owner"]);
  assert.equal(await employee.locator('[name="name"],[name="department"],[name="field-docNo"]').count(),0);
  await employee.locator('[name="field-registered"]').fill("2027-01-02");
  await employee.locator('[name="field-title"]').fill("NCR QA");
  await employee.getByRole("button",{name:"Submit request",exact:true}).click();
  assert.equal(await employee.locator('[name="field-owner"]').evaluate(el=>el.validity.valueMissing),true);
  await employee.locator('[name="field-owner"]').fill("QA Preparer");
  await employee.getByRole("button",{name:"Submit request",exact:true}).click();
  await employee.getByRole("heading",{name:"Request submitted"}).waitFor();
  await employee.getByRole("link",{name:"Track request",exact:true}).click();
  await employee.getByRole("button",{name:"Check status",exact:true}).click();
  await employee.getByText("Check subject",{exact:true}).waitFor();
  assert.deepEqual(await employee.locator('[data-public="revise"] input[required]').evaluateAll(inputs=>inputs.map(f=>f.name)),["field-registered","field-title","field-owner"]);
  assert.equal(await employee.locator('[name="field-docNo"]').count(),0);
  await employee.locator('[name="field-title"]').fill("NCR QA revised");
  await employee.getByRole("button",{name:"Resubmit revised request"}).click();
  await employee.getByText("Pending Approval",{exact:false}).waitFor();
  console.log("PASS: NCR employee form and revision require only date, subject and prepared by");
  await picker.selectOption("letter");await employee.waitForURL("**/request.html");
  assert.equal(await picker.inputValue(),"letter");
  await picker.selectOption("mou");await employee.waitForURL("**/request-services.html?type=mou");
  console.log("PASS: accessible employee dropdown, all 8 request types, category-specific fields, mobile layout, internal category fallback");
  await employee.locator('[name="name"]').fill("QA");await employee.locator('[name="department"]').fill("DCC");
  await employee.locator('[name="field-title"]').fill("Service MOU QA");
  await employee.getByRole("button",{name:"Submit request",exact:true}).click();
  await employee.getByRole("heading",{name:"Request submitted"}).waitFor();
  const trackingLink=employee.getByRole("link",{name:"Track request",exact:true});
  const trackingHref=await trackingLink.getAttribute("href");
  assert.equal(trackingHref,"request-services.html?type=mou&view=track");
  const trackingPage=await svc.newPage();await trackingPage.goto(base+trackingHref);
  await trackingPage.getByRole("heading",{name:"Track or revise request",exact:true}).waitFor();
  assert.equal(await trackingPage.locator('[name="token"]').inputValue(),"");
  assert.equal(await trackingPage.locator('[name="id"]').inputValue(),"");
  await trackingPage.getByRole("link",{name:"Back to request form",exact:true}).click();
  await trackingPage.locator('[data-public="submit"]').waitFor();
  await trackingPage.close();
  await trackingLink.click();
  await employee.waitForURL("**/request-services.html?type=mou&view=track");
  assert.equal(await employee.locator('[name="id"]').inputValue(),"73000000-0000-0000-0000-000000000001");
  assert.match(await employee.locator('[name="token"]').inputValue(),/^[a-f0-9]{64}$/);
  await employee.getByRole("button",{name:"Check status",exact:true}).click();
  await employee.getByText("Add destination",{exact:true}).waitFor();
  await employee.locator('[name="field-to"]').fill("Revised QA partner");
  await employee.getByRole("button",{name:"Resubmit revised request"}).click();
  await employee.getByText("Pending Approval",{exact:false}).waitFor();
  await picker.selectOption("fs");await employee.waitForURL("**/request-services.html?type=fs");
  assert.deepEqual(await employee.locator('[data-public="submit"] input[required]').evaluateAll(inputs=>inputs.map(f=>f.name)),["field-registered","field-title","field-owner"]);
  await employee.locator('[name="field-registered"]').fill("2027-01-02");
  await employee.locator('[name="field-title"]').fill("FS QA");
  await employee.locator('[name="field-owner"]').fill("QA Preparer");
  await employee.getByRole("button",{name:"Submit request",exact:true}).click();
  await employee.getByRole("heading",{name:"Request submitted"}).waitFor();
  await employee.close();
  const admin=await svc.newPage();await admin.clock.setFixedTime(new Date("2026-12-29T07:00:00Z"));await admin.goto(base+"index.html");
  await admin.getByRole("button",{name:"Continue with Google"}).click();
  await admin.locator('[data-page="requests"]').click();
  await admin.locator('[data-request-panel="services"]').click();
  await admin.getByRole("row").filter({hasText:"Service MOU QA"}).getByRole("button",{name:"Review",exact:true}).click();
  await admin.getByRole("button",{name:"Accept",exact:true}).click();
  await admin.getByRole("button",{name:"Complete & register MDL"}).waitFor();
  assert.equal(await admin.evaluate(()=>window.__workspaceQA.data.documents.some(d=>d.serviceRequestId)),false);
  await admin.locator('[name="field-docNo"]').fill("QA-SERVICE-MOU");
  await admin.locator('[name="field-owner"]').fill("QA DCC");
  await admin.getByRole("button",{name:"Complete & register MDL"}).click();
  await admin.getByText("MDL registered:",{exact:false}).waitFor();
  await admin.getByRole("row").filter({hasText:"NCR QA Admin"}).getByRole("button",{name:"Review",exact:true}).click();
  await admin.getByRole("button",{name:"Accept & assign number",exact:true}).click();
  await admin.getByText("Enter the Department and Vendor codes (letters/numbers only).",{exact:true}).waitFor();
  await admin.getByLabel("Department code").fill("mnt");await admin.getByLabel("Vendor code").fill("dfe");
  await admin.getByRole("button",{name:"Accept & assign number",exact:true}).click();
  await admin.locator("[data-ncr-number]").filter({hasText:"SLK-KTG1-ST-NCR-MNT-DFE-012027-0001"}).waitFor();
  assert.equal(await admin.locator('[name="field-docNo"]').inputValue(),"SLK-KTG1-ST-NCR-MNT-DFE-012027-0001");
  assert.equal(await admin.locator('[name="field-docNo"]').evaluate(el=>el.readOnly),true);
  assert.equal(await admin.evaluate(()=>window.__workspaceQA.data.documents.some(d=>d.serviceType==="ncr")),false);
  const ncrTracking=await svc.newPage();
  await ncrTracking.goto(base+"request-services.html?type=ncr&view=track");
  await ncrTracking.locator('[name="id"]').fill("73000000-0000-0000-0000-000000000009");
  await ncrTracking.locator('[name="token"]').fill("f".repeat(64));
  await ncrTracking.getByRole("button",{name:"Check status",exact:true}).click();
  await ncrTracking.locator("[data-ncr-number]").filter({hasText:"SLK-KTG1-ST-NCR-MNT-DFE-012027-0001"}).waitFor();
  await ncrTracking.close();
  await admin.locator('[name="field-rackNo"]').fill("R1");
  await admin.getByRole("button",{name:"Complete & register MDL"}).click();
  await admin.getByText("MDL registered:",{exact:false}).waitFor();
  assert.equal(await admin.evaluate(()=>window.__workspaceQA.data.documents.some(d=>d.serviceType==="ncr"&&d.docNo==="SLK-KTG1-ST-NCR-MNT-DFE-012027-0001")),true);
  console.log("PASS: NCR approval assigns readonly number, employee tracking displays it, admin completes to MDL");
  await admin.getByRole("row").filter({hasText:"FS QA"}).getByRole("button",{name:"Review",exact:true}).click();
  assert.equal(await admin.locator('[name="departmentCode"],[name="vendorCode"]').count(),0);
  await admin.getByRole("button",{name:"Accept & assign number",exact:true}).click();
  await admin.locator("[data-fs-number]").filter({hasText:"SLK-KTG1-FS-2027-001"}).waitFor();
  assert.equal(await admin.locator('[name="field-docNo"]').evaluate(el=>el.readOnly),true);
  assert.equal(await admin.evaluate(()=>window.__workspaceQA.data.documents.some(d=>d.serviceType==="fs")),false);
  const fsTracking=await svc.newPage();
  await fsTracking.goto(base+"request-services.html?type=fs&view=track");
  await fsTracking.locator('[name="id"]').fill("73000000-0000-0000-0000-000000000013");
  await fsTracking.locator('[name="token"]').fill("f".repeat(64));
  await fsTracking.getByRole("button",{name:"Check status",exact:true}).click();
  await fsTracking.locator("[data-fs-number]").filter({hasText:"SLK-KTG1-FS-2027-001"}).waitFor();
  await fsTracking.close();
  await admin.locator('[name="field-rackNo"]').fill("FS-R1");
  await admin.getByRole("button",{name:"Complete & register MDL"}).click();
  await admin.getByText("MDL registered:",{exact:false}).waitFor();
  assert.equal(await admin.evaluate(()=>window.__workspaceQA.data.documents.some(d=>d.serviceType==="fs"&&d.docNo==="SLK-KTG1-FS-2027-001"&&d.rackNo==="FS-R1")),true);
  console.log("PASS: FS approval assigns number without codes, employee tracking displays it, completion registers MDL");
  await admin.locator('[data-page="services"]').click();
  await admin.locator("#service-filter").selectOption("mou");
  await admin.getByText("QA-SERVICE-MOU",{exact:true}).waitFor();
  await admin.locator('[data-page="monitoring"]').click();
  assert.equal(await admin.locator(".mdl-countrow").filter({hasText:"MOU"}).locator("b").innerText(),"1");
  await svc.close();console.log("PASS: employee request, tracking, revision, admin acceptance and completion-to-MDL (mocked)");
  await ctx.close();
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)});

