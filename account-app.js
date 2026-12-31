/* DCC Workspace — two-author collaboration UI (account branch only).
 * Authenticated shared data is the only live data source.
 * Local backups are imported explicitly; not automatically uploaded.
 */
(()=>{"use strict";
const cloud=window.DCCCloud, $=s=>document.querySelector(s), $all=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
const fmt=v=>v?String(v).slice(0,10).split("-").reverse().join("-"):"—";
const iso=v=>{const raw=String(v??"").trim();if(!raw)return"";let s=raw;if(!/^\d{4}-\d{2}-\d{2}$/.test(raw)){const m=raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);if(!m)return null;s=m[3]+"-"+m[2]+"-"+m[1]}return !Number.isNaN(Date.parse(s))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s?s:null};
const shift=(s,n)=>new Date(Date.parse(s+"T00:00:00Z")+n*864e5).toISOString().slice(0,10);
const sunday=s=>shift(s,-new Date(s+"T00:00:00Z").getUTCDay());
const num=v=>Number(v||0).toLocaleString("en-US"), act=(id,label,cls="")=>'<button type="button" class="'+cls+'" data-action="'+esc(id)+'">'+label+"</button>";
const docStatuses=["Draft","Under Review","Pending Approval","Approved","Distributed","Returned","Archived","Superseded"];
const docTypes=["SOP / Procedure","Policy / Manual","Drawing","Technical Document","Report","Letter / Correspondence","Form / Template","Contract / Agreement","Other"];
const actTypes=["Document Registration","Document Review","Approval Follow-up","Document Distribution","Document Revision","Correspondence","Document Archiving","Document Retrieval","Other"];
const done=new Set(["Approved","Distributed","Archived","Superseded"]);
const option=(items,selected)=>items.map(t=>'<option value="'+esc(t)+'" '+(t===selected?"selected":"")+">"+esc(t)+"</option>").join("");
const pill=(s)=>'<span class="pill '+(done.has(s)||s==="Done"?"done":s==="Returned"?"bad":"warn")+'">'+esc(s)+"</span>";
const prettyTime=s=>s?new Date(s).toLocaleString("en-GB",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}).replace(",",""):"—";
const dateField=(title,key,value="",required=false)=>'<label>'+title+'<input name="'+key+'" value="'+(value?esc(fmt(value)):"")+'" placeholder="DD-MM-YYYY" inputmode="numeric" maxlength="10" '+(required?"required":"")+'></label>';
const field=(title,key,value="",type="text",required=false)=>'<label>'+title+'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+(required?"required":"")+'></label>';
const selectField=(title,key,items,value)=>'<label>'+title+'<select name="'+key+'">'+option(items,value)+"</select></label>";
let data={documents:[],activities:[]},state="loading",message="",presence=[],activeUser=null,activeName="",page="overview",mode="monthly",anchor=today(),filter="",search="",editing=null,pendingSave=false,onlineState="";
const dlg=$("#dialog");
let requestPanel="letters",mdlSession=null,serviceFilter="trans-out";
const mdl=window.DCCServices;
const servicesLive=()=>window.DCCServiceRequests?.mode()==="live";
const releaseHeld=()=>{const r=window.DCC_REQUESTS_CONFIG;return !r||r.releasePending===true||r.mode==="disabled"||r.zoomMode==="disabled"};
// Supabase redirects failed Google OAuth attempts back with errors in the
// URL query or hash. Surface them instead of silently showing the login form.
function oauthReturnError(){
 try{
   const query=new URLSearchParams(window.location.search||"");
   const fragment=new URLSearchParams((window.location.hash||"").replace(/^#/,""));
   const code=fragment.get("error_code")||query.get("error_code")||"";
   const reason=fragment.get("error_description")||query.get("error_description")||
     fragment.get("error")||query.get("error")||"";
   if(!reason&&!code)return "";
   // Do not leave a rejected sign-in token or error in the browser address bar.
   try{window.history.replaceState(window.history.state,"",window.location.pathname);}catch{}
   if(code==="signup_disabled"||/sign.?ups? (?:are )?not allowed/i.test(reason)){
     return "Google authentication was rejected because new Supabase user sign-ups are disabled. Ask the DCC administrator to add this Google email in Supabase Authentication > Users. Google Test Users alone are not Supabase users.";
   }
   return ("Google sign-in error"+(code?" ("+code+")":"")+": "+reason).slice(0,440);
 }catch{return ""}
}
let oauthFailure=oauthReturnError();

function userLabel(id){return cloud.getName(id)}
function metadata(record){return record?'<div class="record-byline">Created by <b>'+esc(record._meta?.creator_name||"—")+'</b> · Last edited by <b>'+esc(record._meta?.editor_name||"—")+'</b> · '+esc(prettyTime(record._meta?.updated_at))+'</div>':""}
function notice(text,type="info"){const t=$("#toast");t.classList.remove("hide");t.textContent=text;t.dataset.type=type;t.style.display="block";clearTimeout(notice.timer);notice.timer=setTimeout(()=>t.style.display="none",6500)}
function range(){let first,last;if(mode==="weekly"){first=sunday(anchor);last=shift(first,6)}else if(mode==="yearly"){first=anchor.slice(0,4)+"-01-01";last=anchor.slice(0,4)+"-12-31"}else{first=anchor.slice(0,7)+"-01";last=new Date(Date.UTC(+anchor.slice(0,4),+anchor.slice(5,7),0)).toISOString().slice(0,10)}return{start:first,end:last}}
const inside=(s,r=range())=>Boolean(s&&s>=r.start&&s<=r.end);
function periods(){
 const r=range(),out=[];
 if(mode==="yearly"){
   for(let m=1;m<=12;m++){const s=r.start.slice(0,4)+"-"+String(m).padStart(2,"0");out.push({label:new Date(s+"-01T00:00:00Z").toLocaleString("en-GB",{month:"short",timeZone:"UTC"}),s:s+"-01",e:s+"-31"})}
 }else if(mode==="weekly"){
   for(let i=0;i<7;i++){const s=shift(r.start,i);out.push({label:["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][i],s,e:s})}
 }else{
   let start=sunday(r.start);for(let i=0;start<=r.end&&i<6;i++,start=shift(start,7)){
     const end=shift(start,6);out.push({label:"W"+(i+1),s:start<r.start?r.start:start,e:end>r.end?r.end:end});
   }
 }
 return out;
}
function move(n){if(mode==="weekly")anchor=shift(anchor,n*7);else{const d=new Date(anchor+"T00:00:00Z");d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+n*(mode==="yearly"?12:1));anchor=d.toISOString().slice(0,10)}render()}
function table(headers,records){return'<div class="tablewrap"><table><thead><tr>'+headers.map(x=>"<th>"+x+"</th>").join("")+"</tr></thead><tbody>"+(records.length?records.map(a=>"<tr>"+a.map(x=>"<td>"+x+"</td>").join("")+"</tr>").join(""):'<tr><td colspan="'+headers.length+'">No records found.</td></tr>')+"</tbody></table></div>"}
function cards(){const ds=data.documents,open=ds.filter(x=>!done.has(x.status)),over=open.filter(x=>x.due&&x.due<today());return'<div class="grid">'+[["Registered documents",ds.length,"All time"],["Completed documents",ds.filter(x=>done.has(x.status)).length,"Current status"],["Open documents",open.length,"Current status"],["Overdue documents",over.length,"Needs follow-up"]].map(([label,val,sub])=>'<div class="stat"><span class="muted">'+label+'</span><strong>'+num(val)+'</strong><small>'+sub+"</small></div>").join("")+"</div>"}
function chart(){
 const a=periods(),counts=a.map(x=>data.activities.filter(y=>y.date>=x.s&&y.date<=x.e).reduce((n,y)=>n+Number(y.quantity||0),0)),max=Math.max(1,...counts);
 return'<div class="bars">'+a.map((x,i)=>'<div class="barcol"><small>'+num(counts[i])+'</small><div class="bar '+(i===a.length-1?"latest":"")+'" style="height:'+Math.max(3,135*counts[i]/max)+'px"></div><span>'+esc(x.label)+"</span></div>").join("")+"</div>";
}
function overview(){
 const recent=[...data.activities].sort((a,b)=>(b.date||"").localeCompare(a.date||"")).slice(0,6);
 const soon=data.documents.filter(d=>d.due&&!done.has(d.status)).sort((a,b)=>a.due.localeCompare(b.due)).slice(0,6);
 return cards()+'<div class="two"><section class="panel"><h2>Work activity</h2><p>Output quantity, including ongoing work · '+esc(mode)+'</p>'+chart()+'</section><section class="panel"><h2>Document status</h2><div class="legendlist">'+docStatuses.map(s=>'<div><span>'+esc(s)+'</span><b>'+num(data.documents.filter(d=>d.status===s).length)+"</b></div>").join("")+"</div></section></div>"+
 '<div class="two"><section class="panel"><h2>Upcoming follow-ups</h2>'+table(["Document","Due date","Status","Last edited"],soon.map(d=>[esc(d.title),fmt(d.due),pill(d.status),esc(d._meta?.editor_name||"—")]))+'</section>'+
 '<section class="panel"><h2>Recent activity</h2>'+table(["Date","Activity","By"],recent.map(x=>[fmt(x.date),esc(x.type),esc(x._meta?.creator_name||"—")]))+"</section></div>";
}
function documents(){
 let a=data.documents.filter(d=>(!filter||d.status===filter||d.direction===filter)&&[d.docNo,d.title,d.owner,d.department,d.category,mdl.byId(mdl.serviceOf(d))?.label].join(" ").toLowerCase().includes(search.toLowerCase())).sort((a,b)=>(b.registered||"").localeCompare(a.registered||""));
 return'<section class="panel"><div class="between"><h2>Document Register</h2><span class="small">'+num(a.length)+' records</span></div><div class="toolbar"><input id="dcc-search" placeholder="Search number, title, PIC..." value="'+esc(search)+'"><select id="dcc-filter"><option value="">All statuses / directions</option>'+option([...docStatuses,"Internal","Incoming","Outgoing","Unspecified"],filter)+'</select>'+act("csv-docs","Export CSV")+"</div>"+
 table(["Document No.","Title","Revision","Status","Due","Created by","Last edited by","Actions"],a.map(d=>[esc(d.docNo)+(d.sourceRequestId?'<div class="small">Letter request</div>':""),'<span class="title">'+esc(d.title)+"</span>"+(mdl.byId(mdl.serviceOf(d))?'<div class="small">'+esc(mdl.byId(mdl.serviceOf(d)).label)+"</div>":""),esc(d.revision||"—"),pill(d.status),fmt(d.due),esc(d._meta?.creator_name||"—"),esc(d._meta?.editor_name||"—"),act("edit-doc:"+d.id,"Edit")+act("history:"+d.id,"History")]))+"</section>";
}
function activities(){
 let a=data.activities.filter(d=>inside(d.date)&&(!filter||d.type===filter||d.status===filter)&&[d.type,d.docNo,d.requestor,d.notes].join(" ").toLowerCase().includes(search.toLowerCase())).sort((a,b)=>(b.date||"").localeCompare(a.date||""));
 return'<section class="panel"><div class="between"><h2>Activity Log</h2><span class="small">'+num(a.length)+' entries</span></div><div class="toolbar"><input id="dcc-search" placeholder="Search category, document, notes..." value="'+esc(search)+'"><select id="dcc-filter"><option value="">All categories / statuses</option>'+option([...actTypes,"Done","Ongoing"],filter)+'</select>'+act("csv-activities","Export CSV")+"</div>"+
 table(["Date","Category","Document","Quantity","Status","Created by","Last edited by","Actions"],a.map(d=>[fmt(d.date),esc(d.type),esc(d.docNo||"—"),num(d.quantity),pill(d.status),esc(d._meta?.creator_name||"—"),esc(d._meta?.editor_name||"—"),act("edit-act:"+d.id,"Edit")+act("history:"+d.id,"History")]))+"</section>";
}
function services(){
 const def=mdl.byId(serviceFilter),rows=mdl.selected(data.documents,range(),def.id).filter(d=>[d.docNo,d.title,...def.fields.map(x=>mdl.value(d,x.key))].join(" ").toLowerCase().includes(search.toLowerCase()));
 return '<section class="panel"><div class="between"><h2>'+esc(def.label)+'</h2><span class="small">'+num(rows.length)+' records in selected period</span></div><div class="toolbar"><label>Service category<select id="service-filter">'+mdl.defs.map(d=>'<option value="'+esc(d.id)+'" '+(d.id===def.id?'selected':'')+'>'+esc(d.label)+'</option>').join("")+'</select></label><label>Search<input id="dcc-search" placeholder="Number, subject or other field" value="'+esc(search)+'"></label></div>'+(def.format?'<div class="notice"><b>Numbering:</b> '+esc(def.format)+(def.example?' · Example: '+esc(def.example):'')+'</div>':'')+table(["No.",...def.fields.map(f=>esc(f.label)),"Actions"],rows.map((d,i)=>[i+1,...def.fields.map(f=>esc(f.type==="date"?fmt(mdl.value(d,f.key)):mdl.value(d,f.key))),act("service-edit:"+d.id,"Edit")+act("history:"+d.id,"History")]))+'</section>';
}
function serviceEditor(type,id){
 const def=mdl.byId(type);if(!def)return;
 const d=data.documents.find(x=>x.id===id)||{},other=presence.filter(x=>x.user_id!==activeUser?.id&&x.editing===id);
 const body=def.fields.map(f=>{
  let v=mdl.value(d,f.key);if(f.key==="registered"&&!v)v=today();
  if((d.sourceRequestId&&["docNo","registered"].includes(f.key))||(d.serviceRequestId&&f.key==="docNo"))return '<label>'+esc(f.label)+'<input name="'+f.key+'" value="'+esc(f.type==="date"?fmt(v):v)+'" readonly required></label>';
  return f.type==="date"?dateField(esc(f.label)+(f.required?" *":""),f.key,v,f.required):field(esc(f.label)+(f.required?" *":""),f.key,v,"text",f.required);
 });
 body.push(selectField("Workflow status","workflowStatus",docStatuses,d.status||"Draft"));
 editing={kind:"doc",service:type,id:id||null,version:d._meta?.version??null};cloud.setEditing(id||null);
 openModal((id?"Edit ":"Add ")+esc(def.label),(id?metadata(d):"")+(other.length?'<div class="notice warn">Also being edited by '+esc(other.map(x=>x.name).join(", "))+'</div>':"")+(def.format?'<div class="notice"><b>Numbering:</b> '+esc(def.format)+(def.example?'<br>Example: '+esc(def.example):'')+'</div>':"")+'<form id="edit-form"><div class="formgrid">'+body.join("")+'</div><p class="small">* Required. Row number is assigned automatically. Dates: DD-MM-YYYY.</p><div class="actions">'+(id&&!d.sourceRequestId&&!d.serviceRequestId?act("delete:doc:"+id,"Delete","danger"):"<span></span>")+'<button class="primary" id="save-record" type="submit">Save document</button></div><p id="edit-error" class="error-text" role="alert"></p></form>');
}
function monitoring(){
 const m=mdl.monitor(data.documents,range(),periods()),overallMax=Math.max(1,...Object.values(m.counts));
 const cards='<div class="grid">'+[["Total documents",m.total],["Letter Out",m.counts["Letter Out"]],["Letter In",m.counts["Letter In"]],["Transmittal",m.counts.Transmittal]].map(([k,v])=>'<div class="stat"><span class="muted">'+esc(k)+'</span><strong>'+num(v)+'</strong></div>').join("")+'</div>';
 const summary='<section class="panel"><h2>Monitoring Document</h2><div class="mdl-horizontal">'+mdl.monitoringGroups.map(g=>'<div class="mdl-countrow"><span>'+esc(g)+'</span><div class="mdl-track"><div style="width:'+100*m.counts[g]/overallMax+'%"></div></div><b>'+num(m.counts[g])+'</b></div>').join("")+'</div></section>';
 const graphs='<div class="mdl-chart-grid">'+mdl.monitoringGroups.map(g=>{const max=Math.max(1,...m.rows.map(p=>p.values[g]));return '<section class="panel"><div class="between"><h2>'+esc(g)+'</h2><b>'+num(m.counts[g])+'</b></div><div class="bars">'+m.rows.map((p,i)=>'<div class="barcol" title="'+esc(fmt(p.s)+' – '+fmt(p.e))+'"><small>'+num(p.values[g])+'</small><div class="bar '+(i===m.rows.length-1?"latest":"")+'" style="height:'+Math.max(2,105*p.values[g]/max)+'px"></div><span>'+esc(p.label)+'</span></div>').join("")+'</div></section>'}).join("")+'</div>';
 const detail=mdl.monitor(data.documents,range(),mdl.days(range()));
 const vendors=Object.create(null);for(const d of mdl.selected(data.documents,range(),"inspection")){const name=String(d.from||"Unspecified");vendors[name]=(vendors[name]||0)+1}
 return cards+summary+graphs+'<section class="panel"><h2>Inspection reports by contractor / sender</h2>'+table(["Contractor / sender","Reports"],Object.entries(vendors).map(([k,v])=>[esc(k),num(v)]))+'</section><section class="panel"><h2>Daily monitoring register</h2>'+table(["Date",...mdl.monitoringGroups,"Total"],detail.rows.map(p=>[fmt(p.s),...mdl.monitoringGroups.map(g=>num(p.values[g])),num(p.total)]).concat([["<b>Total</b>",...mdl.monitoringGroups.map(g=>"<b>"+num(m.counts[g])+"</b>"),"<b>"+num(m.total)+"</b>"]]))+'</section>';
}

function reports(){
 const r=range(),log=data.activities.filter(a=>inside(a.date,r)),registered=data.documents.filter(d=>inside(d.registered,r)),completed=data.documents.filter(d=>inside(d.completed,r)&&done.has(d.status)),total=log.reduce((n,a)=>n+Number(a.quantity||0),0),minutes=log.reduce((n,a)=>n+Number(a.minutes||0),0),ongoing=log.filter(a=>a.status==="Ongoing").length;
 const stats=[["Documents registered",registered.length],["Documents completed",completed.length],["Activity entries",log.length],["Quantity incl. ongoing",total],["Minutes logged",minutes],["Ongoing entries",ongoing]];
 return'<div class="grid">'+stats.map(([k,v])=>'<div class="stat"><div class="muted">'+esc(k)+'</div><strong>'+num(v)+"</strong></div>").join("")+'</div><section class="panel"><h2>Activity trend</h2>'+chart()+"</section>"+
 '<section class="panel"><h2>Breakdown by category</h2>'+table(["Activity category","Entries","Output","Minutes"],[...actTypes.map(type=>{const x=log.filter(a=>a.type===type);return[esc(type),num(x.length),num(x.reduce((n,a)=>n+Number(a.quantity||0),0)),num(x.reduce((n,a)=>n+Number(a.minutes||0),0))]}),["<b>Total</b>","<b>"+num(log.length)+"</b>","<b>"+num(total)+"</b>","<b>"+num(minutes)+"</b>"]])+"</section>";
}
function header(){
 const isReady=state==="ready",person=cloud.getUser(),onlineNames=presence.map(p=>p.name).filter(Boolean);
 $all("#nav button").forEach(n=>{const held=n.dataset.page==="requests"&&releaseHeld()&&!servicesLive();n.hidden=held;n.style.display=held?"none":"";n.disabled=!isReady||held;n.classList.toggle("active",n.dataset.page===page)});
 $all("[data-mode]").forEach(n=>{n.disabled=!isReady;n.classList.toggle("active",n.dataset.mode===mode)});
 $("#period-prev").disabled=$("#period-next").disabled=!isReady;
 const labels={overview:"Workspace overview",documents:"Document Register",services:"DCC Services",monitoring:"Monitoring Status",activities:"Activity Log",reports:"DCC Reports",requests:"Incoming Requests"};
 $("#page-title").textContent=isReady?labels[page]:state==="setup"?"Collaboration setup":state==="signed_out"?"Sign in to DCC":state==="onboarding"?"Create your DCC account":state==="denied"?"Access not approved":state==="error"?"Connection problem":"Connecting workspace";
 $("#page-subtitle").textContent=isReady?(page==="requests"?(requestPanel==="services"?"Review and complete DCC service requests.":requestPanel==="zoom"?(window.DCCZoom?.mode()==="live"?"Review Zoom meeting requests and manage scheduling accounts.":"Review demo Zoom meeting requests and scheduling conflicts."):"Review letter number requests and manage reservations."):"Shared documents and work activity · real-time team workspace"):"Invited members · equal access · shared secure records";
 const r=range();$("#period-label").textContent=fmt(r.start)+" – "+fmt(r.end);
 $("#periodbar").style.display=isReady&&page!=="requests"?"":"none";
 $("#data-menu").disabled=!isReady;$("#data-menu").textContent="Data & Backup";
 $(".avatar").textContent=isReady?(activeName||"DCC").split(/\s+/).map(a=>a[0]).slice(0,2).join("").toUpperCase():"DCC";
 const root=$(".head-actions");let bar=$("#dcc-account-menu");if(!bar){bar=document.createElement("div");bar.id="dcc-account-menu";bar.className="member-header";root.insertBefore(bar,$(".avatar"))}
 bar.innerHTML=isReady?'<span class="connected-dot" title="Connected"></span><b>'+esc(activeName)+'</b><span class="online-chip" title="'+esc(onlineNames.join(", "))+'">'+num(presence.length)+' online</span>'+act("account-settings","My account")+act("sign-out","Sign out"):state==="onboarding"?act("sign-out","Sign out"):"";
 $("#heading-actions").innerHTML=!isReady?"":page==="documents"?(releaseHeld()?"":act("mdl-import","Import MDL"))+act("mdl-export","Export MDL")+act("new-doc","+ Add document","primary"):page==="services"?act("mdl-export","Export MDL")+act("new-service","+ Add service record","primary"):page==="monitoring"?act("mdl-export","Export MDL"):page==="activities"?act("new-act","+ Add activity","primary") :page==="reports"?act("mdl-export","Export MDL")+act("excel","Excel")+act("ppt","PowerPoint","primary"):page==="requests"?'<a class="req-button req-primary" href="'+(requestPanel==="services"?"request-services.html":requestPanel==="zoom"?"request-zoom.html":"request.html")+'" target="_blank" rel="noopener">Open employee form ↗</a>':act("new-doc","+ Add document","primary")+act("new-act","+ Add activity","primary");
}
function setupScreen(){
 return'<section class="panel setup-panel"><h2>Secure account setup required</h2><p>The private shared workspace has not been connected to a database yet. Login is disabled until the invited accounts and server-side access rules are configured.</p><div class="notice"><b>Administrator setup:</b> Create a Supabase project; run <code>supabase/schema.sql</code> and <code>supabase/username-auth.sql</code>; deploy <code>dcc-username-login</code>; invite the first two users and allowlist their UUIDs (more can be added later); then set <code>config.js</code> to the project URL and publishable key.</div><p>No passwords or private keys should be committed to GitHub. <b>Main</b> remains unchanged.</p><p><a href="https://github.com/ireneezheng/dccwebreport/tree/account" target="_blank" rel="noopener noreferrer">Account branch setup guide</a></p></section>';
}
function loginScreen(){
 return'<section class="panel auth-panel"><div class="auth-emblem">DCC</div><h2>Welcome back</h2><p>Sign in with your chosen username and password. Only invited DCC team members can access the workspace.</p>'+(oauthFailure?'<div class="notice warn" role="alert"><b>Google sign-in did not finish.</b><p>'+esc(oauthFailure)+'</p></div>':"")+'<form id="login-form"><label>Username<input name="username" autocomplete="username" spellcheck="false" autocapitalize="none" maxlength="24" pattern="[a-zA-Z][a-zA-Z0-9_.-]{2,23}" required placeholder="Your username"></label><label>Password<input name="password" type="password" autocomplete="current-password" required minlength="8"></label><button type="submit" class="primary" id="login-button">Sign in</button></form><div class="auth-separator">or</div><button class="google-login" type="button" data-action="google-login">Continue with Google</button><p class="small">New here? Request an invitation from the DCC administrator. Public registration is disabled.</p></section>';
}
function onboardingScreen(){
 return'<section class="panel auth-panel"><div class="auth-emblem">DCC</div><h2>Set up your account</h2><p>Your invitation has been verified. Choose the username and password you will use to enter DCC Workspace.</p><div class="notice">Only invited team members can create a profile. Your username will also appear beside the records you create or edit.</div><form id="onboarding-form"><label>Choose a username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="24" pattern="[a-zA-Z][a-zA-Z0-9_.-]{2,23}" placeholder="e.g. dcc_irene"></label><p class="small">3–24 characters, starting with a letter. Letters, numbers, dots, underscores and hyphens allowed.</p><label>Create password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><button type="submit" class="primary">Activate my account</button><p id="auth-form-error" class="error-text" role="alert"></p></form>'+act("sign-out","Sign out")+'</section>';
}
function deniedScreen(){
 return'<section class="panel auth-panel"><h2>Access denied</h2><p>'+esc(message||"This Google or DCC account is not on the approved member list.")+'</p>'+act("sign-out","Sign out")+"</section>";
}
function accountSettings(){
 openModal("My account · "+esc(activeName),'<p>Your credentials are protected by Supabase Authentication. Changes to the username will update its display in the DCC workspace.</p><form id="username-form"><label>New username<input name="username" autocapitalize="none" spellcheck="false" autocomplete="username" pattern="[a-zA-Z][a-zA-Z0-9_.-]{2,23}" minlength="3" maxlength="24" required value="'+esc(activeName)+'"></label><button type="submit" class="primary">Update username</button></form><hr><form id="password-form"><label>New password<input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="128" required></label><label>Confirm new password<input type="password" name="confirm" autocomplete="new-password" minlength="12" maxlength="128" required></label><button type="submit">Change password</button></form><p class="small">For additional security, sign out when finished on a shared computer.</p><p id="account-form-error" class="error-text" role="alert"></p>');
}
function clearRequestModule(host){if(!host)return;host._serviceMount?.cleanup?.();host._reqMount?.cleanup?.();host._reqMount=null;window.DCCZoom?.unmountAdmin(host)}
function renderRequests(){
 const app=$("#app");let host=$("#request-module");
 if(!host){if(releaseHeld()&&servicesLive())requestPanel="services";app.innerHTML='<div class="req-service-switch" role="tablist" aria-label="Request service">'+(releaseHeld()?"":'<button type="button" role="tab" data-request-panel="letters">Letter numbers</button><button type="button" role="tab" data-request-panel="zoom">Zoom meetings'+(window.DCCZoom?.mode()==="live"?"":' <span class="req-preview-label">Preview</span>')+'</button>')+(servicesLive()?'<button type="button" role="tab" data-request-panel="services">DCC services</button>':"")+'</div><div id="request-module"></div>';host=$("#request-module");app.querySelectorAll("[data-request-panel]").forEach(b=>b.onclick=()=>{requestPanel=b.dataset.requestPanel;render()})}
 app.querySelectorAll("[data-request-panel]").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.requestPanel===requestPanel)));
 if(host.dataset.variant!==requestPanel){clearRequestModule(host);host.replaceChildren();host.dataset.variant=requestPanel}
 if(requestPanel==="services")window.DCCServiceRequests.mountAdmin(host);else if(requestPanel==="zoom")window.DCCZoom.mountAdmin(host);else window.DCCRequests.mountAdmin(host);
}
function render(){
 if(page==="requests"&&releaseHeld()&&servicesLive())requestPanel="services";
 if(page==="requests"&&releaseHeld()&&!servicesLive())page="overview";
 header();
 if(state==="ready"&&page==="requests"){renderRequests();return;}
 clearRequestModule($("#request-module"));
 $("#app").innerHTML=state==="ready"?page==="overview"?overview():page==="documents"?documents():page==="services"?services():page==="monitoring"?monitoring():page==="activities"?activities():reports():state==="setup"?setupScreen():state==="signed_out"?loginScreen():state==="onboarding"?onboardingScreen():state==="denied"?deniedScreen():'<section class="panel setup-panel"><h2>'+esc(state==="error"?"Unable to connect":"Connecting")+'</h2><p>'+esc(message||"Checking your access to the shared DCC workspace.")+'</p>'+(state==="error"?act("retry","Retry connection"):"")+"</section>";
}
function openModal(title,content){$("#dialog-inner").innerHTML='<div class="between"><h2 id="modal-title">'+title+"</h2>"+act("close","✕")+"</div>"+content;dlg.showModal()}
function closeModal(){if(mdlSession?.busy)return;mdlSession=null;cloud.setEditing(null);editing=null;pendingSave=false;dlg.close()}
function docEditor(id){
 const d=data.documents.find(x=>x.id===id)||{};if(d.serviceType&&mdl.byId(d.serviceType))return serviceEditor(d.serviceType,id);const other=presence.filter(x=>x.user_id!==activeUser?.id&&x.editing===id);
 const body=[
 (d.sourceRequestId?'<label>Document Number<input name="docNo" value="'+esc(d.docNo)+'" readonly required></label>':field("Document Number","docNo",d.docNo||"","text",true)),field("Title","title",d.title||"","text",true),
 selectField("Category","category",docTypes,d.category||docTypes[0]),
 selectField("Direction","direction",["Internal","Incoming","Outgoing","Unspecified"],d.direction||"Internal"),
 field("Revision","revision",d.revision??"00"),
 selectField("Status","status",docStatuses,d.status||"Draft"),
 field("Owner / PIC","owner",d.owner||""),field("Department","department",d.department||""),
 field("Approver","approver",d.approver||""),
 dateField("Registration Date","registered",d.registered||today(),true),
 dateField("Due Date","due",d.due||""),
 dateField("Completion Date","completed",d.completed||""),
 field("Remarks","remarks",d.remarks||"")
 ];
 editing={kind:"doc",id:id||null,version:d._meta?.version??null};
 cloud.setEditing(id||null);
 openModal(id?"Edit document":"Add document",(other.length?'<div class="notice warn">Also editing now: '+esc(other.map(x=>x.name).join(", "))+". Saving detects conflicts.</div>":"")+(id?metadata(d):"")+(d.sourceRequestId?'<div class="notice"><b>From Letter Number Request</b> · Letter date: '+esc(fmt(d.letterDate))+' · The issued number is locked. Archive instead of deleting.</div>':"")+'<form id="edit-form"><div class="formgrid">'+body.join("")+'</div><p class="small">Dates use DD-MM-YYYY. Changes are attributed to your signed-in account.</p><div class="actions">'+(id&&!d.sourceRequestId&&!d.serviceRequestId?act("delete:doc:"+id,"Delete","danger"):"<span></span>")+'<button class="primary" type="submit" id="save-record">Save document</button></div><p id="edit-error" role="alert" class="error-text"></p></form>');
}
function actEditor(id){
 const a=data.activities.find(x=>x.id===id)||{},other=presence.filter(x=>x.user_id!==activeUser?.id&&x.editing===id);
 const body=[dateField("Work Date","date",a.date||today(),true),selectField("Activity Category","type",actTypes,a.type||actTypes[0]),
 field("Linked Document Number","docNo",a.docNo||""),field("Quantity","quantity",a.quantity??1,"number",true),
 field("Duration (minutes)","minutes",a.minutes??0,"number"),
 selectField("Status","status",["Done","Ongoing"],a.status||"Done"),
 field("Requestor","requestor",a.requestor||""),field("Notes","notes",a.notes||"")];
 editing={kind:"act",id:id||null,version:a._meta?.version??null};
 cloud.setEditing(id||null);
 openModal(id?"Edit activity":"Add activity",(other.length?'<div class="notice warn">Also editing now: '+esc(other.map(x=>x.name).join(", "))+". Saving detects conflicts.</div>":"")+(id?metadata(a):"")+'<form id="edit-form"><div class="formgrid">'+body.join("")+'</div><p class="small">Records sync after Save. Ongoing quantities count towards totals.</p><div class="actions">'+(id?act("delete:act:"+id,"Delete","danger"):"<span></span>")+'<button class="primary" type="submit" id="save-record">Save activity</button></div><p id="edit-error" role="alert" class="error-text"></p></form>');
}
async function saveEditor(ev){
 ev.preventDefault();if(pendingSave||!editing)return;
 const form=ev.target,raw=Object.fromEntries(new FormData(form).entries()),kind=editing.kind;
 for(const k of(editing.service?mdl.byId(editing.service).fields.filter(x=>x.type==="date").map(x=>x.key):kind==="doc"?["registered","due","completed"]:["date"])){const v=iso(raw[k]);if(v===null){$("#edit-error").textContent="Invalid "+k+" date. Please use DD-MM-YYYY.";return}raw[k]=v}
 if(editing.service){
   const old=data.documents.find(d=>d.id===editing.id);
   raw.docNo=String(raw.docNo||"").trim();raw.title=String(raw.title||"").trim();
   const issue=mdl.validate(editing.service,raw,{checkNumber:!old||old.docNo!==raw.docNo||mdl.serviceDate(old)!==raw.registered});
   if(issue){$("#edit-error").textContent=issue;return}
   raw.serviceType=editing.service;
   raw.category=old?.category||(editing.service==="contract"?"Contract / Agreement":editing.service.startsWith("letter-")?"Letter / Correspondence":"Other");
   raw.direction=old?.direction||(["letter-in","trans-in"].includes(editing.service)?"Incoming":["letter-out","trans-out"].includes(editing.service)?"Outgoing":"Internal");
   raw.status=raw.workflowStatus||old?.status||"Draft";delete raw.workflowStatus;
   if(old?.letterDate)raw.registered=old.registered;
 }
 if(kind==="doc"){
   const collision=data.documents.find(d=>String(d.docNo||"").trim().toLowerCase()===String(raw.docNo||"").trim().toLowerCase()&&d.id!==editing.id);
   if(collision){$("#edit-error").textContent="This document number is already registered.";return}
 }
 if(kind==="act"){raw.quantity=Number(raw.quantity);raw.minutes=Number(raw.minutes);if(!Number.isFinite(raw.quantity)||raw.quantity<0||!Number.isFinite(raw.minutes)||raw.minutes<0){$("#edit-error").textContent="Quantity and minutes must be non-negative numbers.";return}}
 const current=(kind==="doc"?data.documents:data.activities).find(x=>x.id===editing.id)||{};
 const version=editing.version,record={...current,...raw};
 if(!editing.id)delete record.id;else record.id=editing.id;
 if(kind==="doc"){
   record.history=Array.isArray(current.history)?current.history:[];
   if(current.status&&current.status!==raw.status)record.history=[...record.history,{date:today(),event:"Status changed: "+current.status+" → "+raw.status}];
 }
 pendingSave=true;$("#save-record").disabled=true;$("#save-record").textContent="Saving…";$("#edit-error").textContent="";
 try{await cloud.save(kind,record,version);closeModal();notice("Saved to shared workspace · "+activeName,"success")}
 catch(err){$("#edit-error").textContent=String(err.message||err);notice("Save failed; your unsaved edits are still in this form.","error")}
 finally{pendingSave=false;const b=$("#save-record");if(b){b.disabled=false;b.textContent="Save changes"}}
}
async function removeRecord(kind,id){
 const record=(kind==="doc"?data.documents:data.activities).find(x=>x.id===id);
 if(!record)return;
 if(!confirm("Delete this shared "+(kind==="doc"?"document":"activity")+"? Both accounts will lose access to the record (history is retained)."))return;
 try{await cloud.remove(kind,id,editing?.id===id&&editing?.kind===kind?editing.version:record._meta.version);closeModal();notice("Shared record deleted","success")}
 catch(err){notice(err.message||String(err),"error");const target=$("#edit-error");if(target)target.textContent=err.message}
}
async function showHistory(id){
 try{
 const entries=await cloud.history(id);
 const item=[...data.documents,...data.activities].find(x=>x.id===id);
 const rows=entries.map(entry=>{
   const prev=entry.before_value||{},after=entry.after_value||{};
   const fields=entry.action==="UPDATE"?Object.keys(after).filter(k=>k!=="history"&&JSON.stringify(after[k])!==JSON.stringify(prev[k])).map(k=>k+": "+String(prev[k]??"—")+" → "+String(after[k]??"—")).slice(0,12).join("; "):entry.action==="INSERT"?(after.importSource==="Excel/CSV"?"Imported from Excel/CSV":"Record created"):"Record deleted";
   return'<div class="audit-event"><b>'+esc(entry.action)+'</b> · '+esc(entry.actor_name)+'<div class="small">'+esc(prettyTime(entry.occurred_at))+'</div><p>'+esc(fields)+'</p></div>';
 }).join("");
 openModal("Edit history · "+esc(item?.docNo||item?.type||id),'<p>Recorded automatically by the shared database. Previous versions can be reviewed even after edits.</p><div class="audit-events">'+(rows||"<p>No edits yet.</p>")+"</div>");
 }catch(err){notice("Could not load history: "+err.message,"error")}
}
function download(name,content,type){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}
function csv(items,name){download(name,"\ufeff"+items.map(row=>row.map(x=>'"'+String(x??"").replace(/"/g,'""')+'"').join(",")).join("\r\n"),"text/csv")}
function backup(){download("DCC-shared-backup-"+today()+".json",JSON.stringify({...data,exported_at:new Date().toISOString()},null,2),"application/json")}
function csvDocs(){csv([["No","Title","Type","Direction","Revision","Status","PIC","Registered","Due","Created By","Last Edited By"],...data.documents.map(d=>[d.docNo,d.title,d.category,d.direction,d.revision,d.status,d.owner,fmt(d.registered),fmt(d.due),d._meta?.creator_name,d._meta?.editor_name])],"DCC-Documents.csv")}
function csvActivities(){csv([["Date","Category","Document","Quantity","Minutes","Status","Requestor","Created By","Last Edited By"],...data.activities.map(a=>[fmt(a.date),a.type,a.docNo,a.quantity,a.minutes,a.status,a.requestor,a._meta?.creator_name,a._meta?.editor_name])],"DCC-Activities.csv")}
function openMDLImport(){
 mdlSession={actor:activeUser?.id,book:null,prepared:null,rows:null,busy:false};
 openModal("Import & merge MDL",'<div id="mdl-import-root"><p>Import historical Document Register records from Excel or UTF-8 CSV. Existing records are never overwritten. Only DCC request admins can import.</p><label>Spreadsheet<input id="mdl-file" type="file" accept=".xlsx,.csv"></label><p class="small">Up to 500 data rows per file. Use synthetic data in staging. Required: document number, title and registration date.</p><div id="mdl-options"></div><div id="mdl-mapping"></div><div id="mdl-result" aria-live="polite"></div><p id="mdl-error" class="error-text" role="alert"></p></div>');
}
function mdlError(e){const el=$("#mdl-error");if(el)el.textContent=e?.message||String(e)}
function mdlBusy(s,b){
 s.busy=b;const root=$("#mdl-import-root");if(!root)return;
 root.querySelectorAll("input,select,button").forEach(el=>el.disabled=b);
 const close=dlg.querySelector('[data-action="close"]');if(close)close.disabled=b;
}
async function readMDL(file){
 const s=mdlSession;if(!s||s.busy||!file)return;
 s.book=null;s.prepared=null;s.rows=null;$("#mdl-options").replaceChildren();$("#mdl-mapping").replaceChildren();$("#mdl-result").replaceChildren();mdlError("");mdlBusy(s,true);
 try{
  const book=await window.DCCMDLImport.read(file,window.XLSX);if(mdlSession!==s)return;
  s.book=book;
  $("#mdl-options").innerHTML='<div class="formgrid"><label>Worksheet<select id="mdl-sheet">'+book.names.map((name,i)=>'<option value="'+i+'">'+esc(name)+'</option>').join("")+'</select></label><label>Header row<input id="mdl-header" type="number" min="1" max="20" step="1" value="1"></label></div>';
  prepareMDL();
 }catch(e){if(mdlSession===s)mdlError(e)}finally{if(mdlSession===s)mdlBusy(s,false)}
}
function prepareMDL(){
 const s=mdlSession;if(!s?.book)return;mdlError("");s.prepared=null;s.rows=null;$("#mdl-mapping").replaceChildren();$("#mdl-result").replaceChildren();
 try{
  const api=window.DCCMDLImport;const prep=api.prepare(s.book.rows(s.book.names[Number($("#mdl-sheet").value)]),Number($("#mdl-header").value));s.prepared=prep;
  const mapping=api.autoMap(prep.headers);
  $("#mdl-mapping").innerHTML='<h3>Map spreadsheet columns</h3><p class="small">'+prep.body.length+' data rows · Optional unmapped fields stay blank; category Other, direction Unspecified and status Draft are defaults.</p><div class="formgrid">'+api.fields.map(([key,label,required])=>'<label>'+esc(label)+(required?' *':'')+'<select data-mdl-map="'+key+'"><option value="-1">Not mapped</option>'+prep.headers.map((h,i)=>'<option value="'+i+'" '+(mapping[key]===i?"selected":"")+'>'+esc((i+1)+". "+(h||"(blank header)"))+'</option>').join("")+'</select></label>').join("")+'</div><div class="actions"><span></span>'+act("mdl-preview","Preview & check duplicates","primary")+'</div>';
 }catch(e){mdlError(e)}
}
function mdlTable(s,committed=false){
 const counts={ready:0,imported:0,duplicate:0,invalid:0};for(const row of s.rows)counts[row.status]++;
 $("#mdl-result").innerHTML='<h3>'+(committed?"Import result":"Import preview")+'</h3><p><b>'+counts[committed?"imported":"ready"]+' '+(committed?"imported":"ready")+'</b> · '+counts.duplicate+' duplicates · '+counts.invalid+' invalid</p><div class="mdl-table">'+table(["Row","Document number","Title","Date","Status / reason"],s.rows.map(r=>[esc(r.line),esc(r.record.docNo),esc(r.record.title),esc(fmt(r.record.registered)), '<b class="mdl-'+r.status+'">'+esc(r.status)+'</b><div class="small">'+esc(r.message)+'</div>']))+'</div>'+(committed?'<p class="small">Records were merged without overwriting existing documents. Check the Document Register and edit history.</p>':counts.ready?'<p class="small">Only ready rows will be submitted. The database checks them again before saving. The signed-in importer and import time are audited.</p><div class="actions"><span></span>'+act("mdl-commit","Import "+counts.ready+" ready rows","primary")+'</div>':"");
}
async function previewMDL(){
 const s=mdlSession;if(!s?.prepared||s.busy)return;mdlError("");s.rows=null;$("#mdl-result").replaceChildren();
 try{
  const mapping=Object.fromEntries($all("[data-mdl-map]").map(el=>[el.dataset.mdlMap,Number(el.value)]));
  const rows=window.DCCMDLImport.mapRows(s.prepared,mapping);const valid=rows.filter(r=>!r.error);
  mdlBusy(s,true);const result=valid.length?await cloud.importMDL(valid.map(r=>r.record),false):[];
  if(mdlSession!==s)return;
  let i=0;s.rows=rows.map(r=>r.error?{...r,status:"invalid",message:r.error}:{...r,...result[i++]});
  mdlTable(s);
 }catch(e){if(mdlSession===s)mdlError(e)}finally{if(mdlSession===s)mdlBusy(s,false)}
}
async function commitMDL(){
 const s=mdlSession;if(!s?.rows||s.busy)return;
 const ready=s.rows.filter(r=>r.status==="ready");if(!ready.length)return;
 mdlError("");mdlBusy(s,true);
 try{
  const results=await cloud.importMDL(ready.map(r=>r.record),true);if(mdlSession!==s)return;
  let i=0;s.rows=s.rows.map(r=>r.status==="ready"?{...r,...results[i++]}:r);
  mdlTable(s,true);
  notice("Imported "+results.filter(r=>r.status==="imported").length+" MDL rows.","success");
 }catch(e){if(mdlSession===s)mdlError(e.message+" Check the register or run preview again before retrying.")}finally{if(mdlSession===s)mdlBusy(s,false)}
}
document.addEventListener("change",ev=>{
 if(!mdlSession||mdlSession.busy)return;
 if(ev.target.id==="mdl-file"){readMDL(ev.target.files?.[0]);return}
 if(["mdl-sheet","mdl-header"].includes(ev.target.id)){prepareMDL();return}
 if(ev.target.matches("[data-mdl-map]")){mdlSession.rows=null;$("#mdl-result").replaceChildren();mdlError("")}
});
function dataPanel(){openModal("Data & Backup",'<div class="notice">This is a shared database. Only imported records are uploaded. Import does not replace other members’ work.</div><div class="toolbar">'+act("backup","Download JSON backup","primary")+act("import","Import prior JSON backup")+(releaseHeld()?"":act("mdl-import","Import Excel / CSV"))+"</div><p class='small'>Existing records with matching IDs will be skipped. All newly imported records will show your account as the importer in the audit history.</p>")}
async function importJson(file){
 if(!file)return;
 try{
   const payload=JSON.parse(await file.text());
   const count=(payload.documents?.length||0)+(payload.activities?.length||0);
   if(!Array.isArray(payload.documents)||!Array.isArray(payload.activities))throw Error("File must contain documents and activities arrays");
   if(!confirm("Import "+count+" records into the SHARED workspace? Existing record IDs will be skipped."))return;
   notice("Importing "+count+" records…");
   const result=await cloud.importBackup(payload);
   closeModal();notice("Imported "+result.saved+" records, skipped "+result.skipped+(result.errors.length?", errors: "+result.errors.slice(0,2).join("; "):""),result.errors.length?"error":"success");
 }catch(err){notice("Import failed: "+err.message,"error")}finally{$("#backup-input").value=""}
}
document.addEventListener("click",async ev=>{
 const b=ev.target.closest("[data-action]");if(!b)return;const cmd=b.dataset.action;
 if(cmd==="close"){closeModal();return}
 if(cmd==="mdl-import"){if(!releaseHeld()&&state==="ready"&&!mdlSession?.busy)openMDLImport();return}
 if(cmd==="mdl-preview"){await previewMDL();return}
 if(cmd==="mdl-commit"){await commitMDL();return}
 if(cmd==="account-settings"){accountSettings();return}
 if(cmd==="google-login"){try{await cloud.signInWithGoogle()}catch(err){notice(err.message||"Google Sign-In failed","error")}return}
 if(cmd==="mdl-export"){try{mdl.exportMDL(data.documents,range(),window.XLSX)}catch(err){notice("MDL export failed: "+err.message,"error")}return}
 if(cmd==="new-service"){serviceEditor(serviceFilter);return}
 if(cmd.startsWith("service-edit:")){const id=cmd.slice(13),d=data.documents.find(x=>x.id===id);if(d)serviceEditor(mdl.serviceOf(d),id);return}
 if(cmd==="new-doc"){docEditor();return}if(cmd==="new-act"){actEditor();return}
 if(cmd.startsWith("edit-doc:")){docEditor(cmd.slice(9));return}
 if(cmd.startsWith("edit-act:")){actEditor(cmd.slice(9));return}
 if(cmd.startsWith("history:")){await showHistory(cmd.slice(8));return}
 if(cmd.startsWith("delete:")){const [_,kind,id]=cmd.split(":");await removeRecord(kind,id);return}
 if(cmd==="backup"){backup();return}if(cmd==="import"){$("#backup-input").click();return}
 if(cmd==="csv-docs"){csvDocs();return}if(cmd==="csv-activities"){csvActivities();return}
 if(cmd==="sign-out"){try{await cloud.signOut();closeModal()}catch(err){notice(err.message,"error")}return}
 if(cmd==="retry"){try{await cloud.reconnect()}catch(err){notice(err.message,"error")}return}
 if(cmd==="excel"||cmd==="ppt"){
   try{if(!window.DCCExports)throw Error("Export module unavailable");await window.DCCExports[cmd](data,range(),mode)}
   catch(err){notice("Export failed: "+err.message,"error")}return
 }
});
document.addEventListener("submit",async ev=>{
 if(ev.target.id==="edit-form"){await saveEditor(ev);return}
 if(ev.target.id==="login-form"){
   ev.preventDefault();const form=ev.target,values=new FormData(form),btn=form.querySelector("button");
   btn.disabled=true;btn.textContent="Signing in…";
   try{await cloud.signIn(values.get("username"),values.get("password"))}
   catch(err){notice(err.message||"Sign in failed","error");btn.disabled=false;btn.textContent="Sign in"}
   return
 }
 if(ev.target.id==="onboarding-form"){
   ev.preventDefault();const form=ev.target,values=new FormData(form),btn=form.querySelector("button");
   const msg=$("#auth-form-error");msg.textContent="";
   if(values.get("password")!==values.get("confirm")){msg.textContent="Passwords do not match.";return}
   btn.disabled=true;btn.textContent="Activating…";
   try{await cloud.finishSetup(values.get("username"),values.get("password"));notice("Account activated. Welcome!","success")}
   catch(err){msg.textContent=err.message||String(err);btn.disabled=false;btn.textContent="Activate my account"}
   return
 }
 if(ev.target.id==="username-form"){
   ev.preventDefault();const form=ev.target,btn=form.querySelector("button");btn.disabled=true;
   try{await cloud.updateUsername(new FormData(form).get("username"));closeModal();notice("Username updated successfully","success")}
   catch(err){const msg=$("#account-form-error");if(msg)msg.textContent=err.message||String(err)}
   finally{btn.disabled=false}return
 }
 if(ev.target.id==="password-form"){
   ev.preventDefault();const form=ev.target,values=new FormData(form),btn=form.querySelector("button");
   const msg=$("#account-form-error");if(msg)msg.textContent="";
   if(values.get("password")!==values.get("confirm")){if(msg)msg.textContent="Passwords do not match.";return}
   btn.disabled=true;
   try{await cloud.updatePassword(values.get("password"));closeModal();notice("Password updated successfully","success")}
   catch(err){if(msg)msg.textContent=err.message||String(err)}
   finally{btn.disabled=false}return
 }
});
document.addEventListener("input",ev=>{
 if(ev.target.id!=="dcc-search")return;
 search=ev.target.value;const n=ev.target.selectionStart;render();const el=$("#dcc-search");if(el){el.focus();el.setSelectionRange(n,n)}
});
document.addEventListener("change",ev=>{if(ev.target.id==="dcc-filter"){filter=ev.target.value;render()}if(ev.target.id==="service-filter"){serviceFilter=ev.target.value;render()}});
$all("#nav button").forEach(b=>b.addEventListener("click",()=>{if(state!=="ready"||(b.dataset.page==="requests"&&releaseHeld()&&!servicesLive()))return;page=b.dataset.page;filter=search="";render()}));
$all("[data-mode]").forEach(b=>b.addEventListener("click",()=>{if(state!=="ready")return;mode=b.dataset.mode;render()}));
$("#period-prev").onclick=()=>{if(state==="ready")move(-1)};$("#period-next").onclick=()=>{if(state==="ready")move(1)};
$("#backup-input").addEventListener("change",ev=>importJson(ev.target.files?.[0]));
$("#data-menu").addEventListener("click",()=>{if(state==="ready")dataPanel()});
dlg.addEventListener("cancel",ev=>{if(mdlSession?.busy)ev.preventDefault()});
dlg.addEventListener("close",()=>{mdlSession=null;editing=null;pendingSave=false;cloud.setEditing(null)});
window.addEventListener("dcc-open-document",async ev=>{if(state!=="ready"||typeof ev.detail?.docNo!=="string")return;page="documents";filter="";search=ev.detail.docNo;render();try{await cloud.refresh()}catch(err){notice(err.message||"Unable to refresh Document Register","error")}});
cloud.start({
 onData:records=>{data=records;if(state==="ready")render()},
 onStatus:o=>{if(!["ready","loading","reconnecting"].includes(o.state)||mdlSession&&o.user?.id!==mdlSession.actor){mdlSession=null;if(dlg.open&&$("#mdl-import-root"))dlg.close()}state=o.state;message=o.detail||"";activeUser=o.user;activeName=o.displayName||"";presence=o.online||[];render()},
 onPresence:online=>{presence=online;if(state==="ready")header()}
}).catch(err=>{state="error";message=err.message||String(err);render()});
render();
})();



