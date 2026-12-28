/* Letter number requests — UI prototype only. Do not use for production or sensitive data.
   This module intentionally uses a dedicated browser-only demo store, not DCCCloud. */
(()=>{"use strict";
const KEY="dcc-request-ui-preview-v1";
const STATUSES=["Pending Approval","Reserved","Issued","Return Requested","Available","Rejected"];
const STATES={"Pending Approval":"pending","Reserved":"reserved","Issued":"issued","Return Requested":"return","Available":"available","Rejected":"rejected"};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
const fmt=v=>v?String(v).slice(0,10).split("-").reverse().join("-"):"—";
const time=v=>v?new Date(v).toLocaleString("en-GB",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}):"—";
const stamp=()=>new Date().toISOString();
const pill=s=>'<span class="req-pill '+(STATES[s]||"")+'">'+esc(s)+'</span>';
const required='<span class="req-required" aria-label="required">*</span>';
const disclaimer='<div class="req-preview" role="note"><b>UI preview only</b> · Sample data and demo numbers are stored in this browser. Do not enter real confidential information. No requests are sent to DCC yet.</div>';
const demoNumber=(seq,year)=>"DEMO-"+String(seq).padStart(4,"0")+"/"+year;
const makeId=()=>{let id;do{id="REQ-"+(globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)+Date.now()).replace(/-/g,"").slice(0,12).toUpperCase()}while(read().some(r=>r.id===id));return id};
const sampleDate="2026-12-28",sampleTime="2026-12-28T02:30:00.000Z";
const event=(title,detail="",at=stamp())=>({title,detail,at});
function sample(id,department,type,subject,status,seq=null,extra={}){
 const base={id:"REQ-DEMO-"+id,name:"Sample employee",department,type,subject,date:sampleDate,whatsapp:"",status,created:sampleTime,seq,year:2026,number:seq?demoNumber(seq,2026):"",history:[event("Request submitted","Sample employee",sampleTime)]};
 if(seq)base.history.push(event("Number reserved",base.number+" · Demo DCC admin",sampleTime));
 if(status==="Issued")base.history.push(event("Document issued","Demo DCC admin",sampleTime));
 if(status==="Return Requested")base.history.push(event("Return requested","Number confirmed unused · Sample employee",sampleTime));
 if(status==="Available"){base.history.push(event("Number released","Unused number confirmed · Demo DCC admin",sampleTime))}
 return {...base,...extra};
}
function seeds(){
 return [
 sample("005","Maintenance","Outgoing letter","Request for equipment inspection","Pending Approval"),
 sample("004","HSE","Internal letter","Environmental awareness campaign","Pending Approval"),
 sample("003","Operation","Outgoing letter","Operational coordination","Reserved",2),
 sample("002","Technical","Internal letter","Technical review meeting","Return Requested",3,{returnReason:"The planned letter was cancelled.",unusedConfirmed:true}),
 sample("001","Administration","Outgoing letter","Vendor coordination","Issued",1),
 sample("000","Maintenance","Outgoing letter","Cancelled sample correspondence","Available",4,{unusedConfirmed:true})
 ];
}
let volatile=null;
function read(){
 try{const raw=localStorage.getItem(KEY);if(raw){const parsed=JSON.parse(raw);if(Array.isArray(parsed))return parsed}}
 catch{}
 if(!volatile){volatile=seeds();try{localStorage.setItem(KEY,JSON.stringify(volatile))}catch{}}
 return JSON.parse(JSON.stringify(volatile));
}
function write(records){volatile=JSON.parse(JSON.stringify(records));try{localStorage.setItem(KEY,JSON.stringify(records))}catch{}}
const byId=id=>read().find(r=>r.id===id);
function change(id,mutate){
 const records=read(),target=records.find(r=>r.id===id);
 if(!target)throw Error("Request not found.");
 mutate(target,records);write(records);return target;
}
const available=r=>r.status==="Available"&&r.number&&!r.reusedBy;
const activeNumber=r=>["Reserved","Issued","Return Requested"].includes(r.status)&&r.number;
function reserve(id){
 return change(id,(r,records)=>{
  if(r.status!=="Pending Approval")throw Error("Only pending requests can be reserved.");
  const year=Number(r.date.slice(0,4)),reusable=records.filter(x=>available(x)&&x.year===year&&!records.some(y=>y.id!==x.id&&activeNumber(y)&&y.number===x.number)).sort((a,b)=>a.seq-b.seq)[0];
  if(reusable){
   r.seq=reusable.seq;r.year=year;r.number=reusable.number;reusable.reusedBy=r.id;
   reusable.history.push(event("Number reused","Reassigned to "+r.id+" · Demo DCC admin"));
  }else{
   r.seq=Math.max(0,...records.filter(x=>x.year===year).map(x=>Number(x.seq)||0))+1;
   r.year=year;r.number=demoNumber(r.seq,year);
  }
  r.status="Reserved";r.history.push(event("Number reserved",r.number+(reusable?" · Reused from "+reusable.id:"")+" · Demo DCC admin"));
 });
}
function issued(id){return change(id,r=>{if(r.status!=="Reserved")throw Error("Only reserved numbers may be issued.");r.status="Issued";r.history.push(event("Document issued","Demo DCC admin"))})}
function rejectRequest(id,reason){return change(id,r=>{if(r.status!=="Pending Approval")throw Error("Only pending requests may be rejected.");r.status="Rejected";r.rejectReason=reason;r.history.push(event("Request rejected",reason+" · Demo DCC admin"))})}
function requestReturn(id,reason){return change(id,r=>{if(r.status!=="Reserved")throw Error("Only an unused reserved number can be returned. Issued numbers cannot be reused.");r.status="Return Requested";r.returnReason=reason;r.unusedConfirmed=true;r.history.push(event("Return requested",reason+" · Employee confirmed number was unused"))})}
function release(id){return change(id,r=>{if(r.status!=="Return Requested"||!r.unusedConfirmed)throw Error("An unused-number return request is required.");r.status="Available";r.history.push(event("Number released",r.number+" is available for reuse · Demo DCC admin"))})}
function declineReturn(id,reason){return change(id,r=>{if(r.status!=="Return Requested")throw Error("No active return request.");r.status="Reserved";r.unusedConfirmed=false;r.history.push(event("Return declined",reason+" · Demo DCC admin"))})}
const returnUrl=id=>new URL("request.html?return="+encodeURIComponent(id),location.href).href;
const noteFor=r=>r.status==="Rejected"?"Hello "+r.name+", your letter number request "+r.id+" has been rejected. Reason: "+(r.rejectReason||"—")+".":("Hello "+r.name+", your letter number request "+r.id+" has been approved and a number has been reserved.\n\nLetter number: "+r.number+"\nSubject: "+r.subject+"\nLetter date: "+fmt(r.date)+"\n\nIf you do not use this reserved number, please submit a return request using this link:\n"+returnUrl(r.id)+"\n\nDCC · PLTU KALTENG-1 (UI preview)");
const normalizedPhone=v=>String(v||"").replace(/[^\d]/g,"").replace(/^0/,"62");
const waUrl=(r,msg)=>{let phone=normalizedPhone(r.whatsapp);return /^[1-9]\d{7,14}$/.test(phone)?"https://wa.me/"+phone+"?text="+encodeURIComponent(msg):""};
function mountPublic(root){
 let tab=new URLSearchParams(location.search).has("return")?"return":"new";
 let prefill=new URLSearchParams(location.search).get("return")||"";
 const newForm=()=>'<section class="req-card"><form class="req-form" id="req-submit">'+
 '<label>Full name '+required+'<input name="name" required maxlength="100" autocomplete="name" placeholder="Your name"></label>'+
 '<div class="req-form-grid"><label>Department '+required+'<input name="department" required maxlength="80" placeholder="e.g. Maintenance"></label><label>Letter type '+required+'<select name="type" required><option value="">Select letter type</option><option>Internal letter</option><option>Outgoing letter</option><option>Other</option></select></label></div>'+
 '<label>Subject '+required+'<textarea name="subject" required maxlength="250" placeholder="Enter the subject of the letter" rows="3"></textarea></label>'+
 '<div class="req-form-grid"><label>Letter date '+required+'<input type="date" name="date" required value="'+today()+'"></label><label>WhatsApp number '+required+'<input name="whatsapp" required type="tel" maxlength="22" autocomplete="tel" inputmode="tel" placeholder="e.g. +62 812…"></label></div>'+
 '<p class="req-note">DCC will review the request before reserving a number and will reply via WhatsApp. Submitting this preview does not send a real request.</p><div class="req-alert" role="alert" id="req-error"></div><button class="req-button req-primary" type="submit">Submit request</button></form></section>';
 const returnForm=()=>'<section class="req-card"><form class="req-form" id="req-return">'+
 '<label>Request ID '+required+'<input name="id" required maxlength="40" value="'+esc(prefill)+'" placeholder="REQ-…"></label>'+
 '<label>Reason for returning the number '+required+'<textarea name="reason" rows="3" required maxlength="400" placeholder="Explain why the letter was not used."></textarea></label>'+
 '<label class="req-check"><input type="checkbox" name="unused" required><span>I confirm that the reserved number has not been used on an official, signed, or distributed letter.</span></label>'+
 '<p class="req-note">DCC must approve the return before the number becomes available again. Issued numbers cannot be released.</p><div class="req-alert" role="alert" id="req-error"></div><button class="req-button req-primary" type="submit">Submit return request</button></form></section>';
 function render(){
  root.innerHTML='<h1 class="req-public-title">Letter Number Request</h1><p class="req-public-intro">Request a new letter number or return one that was reserved but never used. No DCC account is required.</p>'+disclaimer+
  '<div class="req-tabs" role="tablist" aria-label="Request type"><button type="button" role="tab" data-req-tab="new" aria-selected="'+(tab==="new")+'">New request</button><button type="button" role="tab" data-req-tab="return" aria-selected="'+(tab==="return")+'">Return a number</button></div>'+(tab==="new"?newForm():returnForm());
  root.querySelectorAll("[data-req-tab]").forEach(b=>b.onclick=()=>{tab=b.dataset.reqTab;render()});
  root.querySelector("form").onsubmit=submit;
 }
 function confirmation(r,returned){
  root.innerHTML=disclaimer+'<section class="req-card req-confirm"><div class="req-confirm-icon" aria-hidden="true">✓</div><h1 class="req-public-title">'+(returned?"Return requested":"Request submitted")+'</h1><p class="req-public-intro">'+(returned?"Your demo return request is waiting for DCC approval. The number is not available for reuse yet.":"Your demo request is recorded and awaiting DCC approval. Keep this Request ID for reference.")+'</p><div class="req-ticket"><span class="req-note">REQUEST ID</span><strong>'+esc(r.id)+'</strong>'+pill(r.status)+'</div><button class="req-button req-primary" id="req-again">Back to request form</button></section>';
  root.querySelector("#req-again").onclick=()=>{tab="new";prefill="";render()};
 }
 function submit(ev){
  ev.preventDefault();const f=ev.target,values=Object.fromEntries(new FormData(f)),err=root.querySelector("#req-error");
  try{
   if(f.id==="req-submit"){
    const v={name:values.name.trim(),department:values.department.trim(),type:values.type,subject:values.subject.trim(),date:values.date,whatsapp:values.whatsapp.trim()};
    if(!v.name||!v.department||!v.subject)throw Error("Please complete all required fields.");
    if(!/^[1-9]\d{7,14}$/.test(normalizedPhone(v.whatsapp)))throw Error("Enter a valid WhatsApp number including country code.");
    if(!/^\d{4}-\d{2}-\d{2}$/.test(v.date))throw Error("Select the letter date.");
    const r={...v,id:makeId(),status:"Pending Approval",created:stamp(),history:[event("Request submitted",v.name)]};
    const records=read();records.unshift(r);write(records);confirmation(r,false);
   }else{
    const reason=values.reason.trim(),id=values.id.trim().toUpperCase();
    if(!reason||!values.unused)throw Error("A reason and confirmation of non-use are required.");
    const r=requestReturn(id,reason);confirmation(r,true);
   }
  }catch(e){err.textContent=e.message}
 }
 render();
}
let adminState={filter:"All statuses",search:"",selected:null,notice:""};
function mountAdmin(root){
 // The workspace passes its authenticated view here; this remains demo-only even there.
 // The separate request-admin.html is explicitly a public visual preview.
 const state=adminState;
 function visible(records){const search=state.search.trim().toLowerCase();return records.filter(r=>(state.filter==="All statuses"||r.status===state.filter)&&(state.filter!=="Available"||available(r))&&[r.id,r.subject,r.department,r.name,r.type,r.number].join(" ").toLowerCase().includes(search))}
 function stats(records){return STATUSES.slice(0,5).map(s=>{const count=s==="Available"?records.filter(available).length:records.filter(r=>r.status===s).length;return '<button type="button" class="req-stat '+(state.filter===s?"active":"")+'" data-req-filter="'+s+'" aria-pressed="'+(state.filter===s)+'"><span class="req-stat-label"><span class="req-dot '+STATES[s]+'"></span>'+s+'</span><strong>'+count+'</strong></button>'}).join("")}
 function list(records){return records.length?records.map(r=>'<button type="button" class="req-list-item" data-req-select="'+esc(r.id)+'" aria-pressed="'+(state.selected===r.id)+'"><span><span class="req-list-subject">'+esc(r.subject)+'</span><span class="req-list-meta">'+esc(r.department)+' · '+esc(r.type)+' · '+fmt(r.date)+'</span><span class="req-list-id">'+esc(r.id)+(r.number?" · "+esc(r.number):"")+'</span></span><span>'+pill(r.reusedBy?"Available":r.status)+(r.reusedBy?'<span class="req-list-id">Reused</span>':'<span class="req-chevron" aria-hidden="true">›</span>')+'</span></button>').join(""):'<div class="req-empty">No requests match this filter.</div>'}
 function detail(r){
  if(!r)return '<div class="req-card req-empty">Select a request to review its details.</div>';
  const items=[["Requester",r.name],["Department",r.department],["Letter type",r.type],["Letter date",fmt(r.date)],["WhatsApp",r.whatsapp||"Not provided (sample)"],["Submitted",time(r.created)]];
  const status=r.status,showMessage=["Reserved","Issued","Return Requested","Rejected"].includes(status),msg=noteFor(r);
  let actions="";
  if(status==="Pending Approval")actions='<button class="req-button req-danger" type="button" data-req-action="reject">Reject request</button><button class="req-button req-primary" type="button" data-req-action="reserve">Approve &amp; reserve</button>';
  if(status==="Reserved")actions='<a class="req-button" href="'+esc(returnUrl(r.id))+'" target="_blank" rel="noopener">Return form ↗</a><button class="req-button req-primary" type="button" data-req-action="issue">Mark as issued</button>';
  if(status==="Return Requested")actions='<button class="req-button" type="button" data-req-action="decline">Decline return</button><button class="req-button req-primary" type="button" data-req-action="release">Approve release</button>';
  const hint=status==="Pending Approval"?"A demo number will be reserved only after DCC approves this request.":status==="Reserved"?"Reserved for this request; not yet issued.":status==="Issued"?"Officially used in the demo. This number cannot be reused.":status==="Return Requested"?"A return is awaiting approval. This number remains reserved.":status==="Available"?(r.reusedBy?"Previously released and already reassigned to "+r.reusedBy+".":"Released after non-use confirmation; available for reuse."):"This request was rejected.";
  return '<section class="req-card req-detail"><div class="req-detail-top"><div><div class="req-detail-id">'+esc(r.id)+'</div><h2>'+esc(r.subject)+'</h2></div>'+pill(status)+'</div><dl class="req-detail-grid">'+items.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join("")+'</dl>'+
  '<div class="req-number-box"><div class="req-note">Letter number</div><strong>'+esc(r.number||"Not allocated")+'</strong><p class="req-note">'+esc(hint)+'</p></div>'+
  (r.returnReason&&["Return Requested","Available"].includes(status)?'<div class="req-return-note"><b>Return reason:</b> '+esc(r.returnReason)+'<br>Requester confirmed number was unused.</div>':"")+
  (r.rejectReason?'<div class="req-return-note"><b>Rejection reason:</b> '+esc(r.rejectReason)+'</div>':"")+
  (actions?'<div class="req-actions">'+actions+'</div>':"")+
  '<p class="req-live" role="status" id="req-admin-notice">'+esc(state.notice)+'</p>'+
  (showMessage?'<div class="req-section"><h3>WhatsApp reply</h3><p class="req-note">Edit the draft if needed. DCC sends it manually; nothing is sent automatically.</p><textarea class="req-message" aria-label="WhatsApp reply draft" id="req-msg" rows="6">'+esc(msg)+'</textarea><div class="req-actions"><button class="req-button" type="button" data-req-action="copy">Copy message</button><button class="req-button req-wa" type="button" data-req-action="whatsapp" '+(waUrl(r,msg)?"":"disabled title='No demo WhatsApp number'")+'>Open WhatsApp ↗</button></div></div>':"")+
  '<div class="req-section"><h3>Request history</h3><ol class="req-history">'+[...(r.history||[])].reverse().map(h=>'<li><strong>'+esc(h.title)+'</strong>'+esc(h.detail)+'<time>'+esc(time(h.at))+'</time></li>').join("")+'</ol></div></section>'
 }
 function render(focusSearch=false){
  const records=read(),results=visible(records);
  if(!results.some(r=>r.id===state.selected))state.selected=results[0]?.id||null;
  const selected=results.find(r=>r.id===state.selected);
  root.innerHTML='<div class="req-admin">'+disclaimer+'<div class="req-stats">'+stats(records)+'</div><div class="req-admin-body"><section class="req-card req-queue"><div class="req-queue-head"><div class="req-queue-headline"><h2>Request queue</h2><span>'+results.length+' request'+(results.length===1?"":"s")+'</span></div><div class="req-filters"><input class="req-search" id="req-search" aria-label="Search requests" placeholder="Search ID, subject, department…" value="'+esc(state.search)+'"><select id="req-filter" aria-label="Filter by status">'+["All statuses",...STATUSES].map(s=>'<option '+(state.filter===s?"selected":"")+'>'+esc(s)+'</option>').join("")+'</select></div></div><div class="req-list">'+list(results)+'</div></section><div id="req-detail">'+detail(selected)+'</div></div><div class="req-bottom-note">This is a frontend-only prototype. Production number format, database, employee access, and admin permissions will be configured separately.</div></div>';
  root.querySelectorAll("[data-req-filter]").forEach(b=>b.onclick=()=>{state.filter=state.filter===b.dataset.reqFilter?"All statuses":b.dataset.reqFilter;state.notice="";render()});
  root.querySelector("#req-filter").onchange=e=>{state.filter=e.target.value;state.notice="";render()};
  root.querySelector("#req-search").oninput=e=>{state.search=e.target.value;const p=e.target.selectionStart;render(true);root.querySelector("#req-search").setSelectionRange(p,p)};
  root.querySelectorAll("[data-req-select]").forEach(b=>b.onclick=()=>{state.selected=b.dataset.reqSelect;state.notice="";render();if(matchMedia("(max-width: 950px)").matches)root.querySelector("#req-detail").scrollIntoView({behavior:"smooth",block:"start"})});
  root.querySelectorAll("[data-req-action]").forEach(b=>b.onclick=()=>act(b.dataset.reqAction));
  if(focusSearch)root.querySelector("#req-search").focus();
 }
 function showNotice(s){state.notice=s;const p=root.querySelector("#req-admin-notice");if(p)p.textContent=s}
 function confirmAction(title,text,action,opts={}){
  const d=document.createElement("dialog");d.className="req-dialog";d.setAttribute("aria-label",title);
  d.innerHTML='<div class="between"><h2>'+esc(title)+'</h2><button type="button" class="req-button" data-cancel aria-label="Close">✕</button></div><p>'+esc(text)+'</p><form class="req-form">'+(opts.reason?'<label>Reason '+required+'<textarea name="reason" required maxlength="400" rows="3"></textarea></label>':"")+(opts.confirm?'<label class="req-check"><input type="checkbox" name="confirmed" required><span>'+esc(opts.confirm)+'</span></label>':"")+'<div class="req-alert" role="alert"></div><div class="req-actions"><button type="button" class="req-button" data-cancel>Cancel</button><button class="req-button req-primary" type="submit">'+esc(opts.label||"Confirm")+'</button></div></form>';
  document.body.appendChild(d);
  d.querySelectorAll("[data-cancel]").forEach(b=>b.onclick=()=>d.close());
  d.addEventListener("close",()=>d.remove(),{once:true});
  d.querySelector("form").onsubmit=e=>{e.preventDefault();try{const v=Object.fromEntries(new FormData(e.target));if(opts.reason&&!v.reason.trim())throw Error("Enter a reason.");action(v);d.close()}catch(err){d.querySelector(".req-alert").textContent=err.message}};
  d.showModal();
 }
 function after(r,msg){state.filter="All statuses";state.search="";state.selected=r.id;state.notice=msg;render()}
 async function act(cmd){
  const r=byId(state.selected);if(!r)return;
  try{
   if(cmd==="reserve")confirmAction("Approve & reserve","Reserve a demo letter number for this request. An available number will be reused first.",()=>after(reserve(r.id),"Demo reservation created. Review the WhatsApp draft."),{label:"Reserve number"});
   if(cmd==="issue")confirmAction("Mark document as issued","Only mark as issued once the reserved number has actually been used on an official letter. Issued numbers cannot be reused.",()=>after(issued(r.id),"Marked as issued in the demo."),{confirm:"I confirm the letter number has been used officially.",label:"Mark as issued"});
   if(cmd==="reject")confirmAction("Reject request","Provide a reason to include in the WhatsApp reply.",v=>after(rejectRequest(r.id,v.reason.trim()),"Rejection recorded. A WhatsApp draft is ready."),{reason:true,label:"Reject request"});
   if(cmd==="release")confirmAction("Release reserved number","This will make the number eligible for reuse. The original request and its audit history remain visible.",()=>after(release(r.id),"Number released in the demo."),{confirm:"I have verified that this number has never been used on an official letter.",label:"Release number"});
   if(cmd==="decline")confirmAction("Decline return","The number will remain reserved for the original request.",v=>after(declineReturn(r.id,v.reason.trim()),"Return declined. Number remains reserved."),{reason:true,label:"Decline return"});
   if(cmd==="copy"){const message=root.querySelector("#req-msg").value;try{await navigator.clipboard.writeText(message);showNotice("Message copied.")}catch{const input=root.querySelector("#req-msg");input.focus();input.select();showNotice("Select and copy the message manually.")}}
   if(cmd==="whatsapp"){const url=waUrl(r,root.querySelector("#req-msg").value);if(url)window.open(url,"_blank","noopener,noreferrer")}
  }catch(e){showNotice(e.message)}
 }
 // Synchronize the demo queue if the employee submits in another tab of this browser.
 if(root._reqStorageHandler)window.removeEventListener("storage",root._reqStorageHandler);
 root._reqStorageHandler=e=>{if(e.key===KEY&&root.querySelector(".req-admin"))render()};
 window.addEventListener("storage",root._reqStorageHandler);
 render();
}
window.DCCRequests={mountPublic,mountAdmin};
})();
