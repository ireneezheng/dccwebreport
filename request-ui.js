/* Letter number requests — explicit demo/live modes. Demo storage is never used in live mode. */
(()=>{"use strict";
const API=window.DCCRequestAPI;
const live=()=>API?.mode()==="live";
const KEY="dcc-request-ui-preview-v2";
const STATUSES=["Pending Approval","Reserved","Issued","Return Requested","Available","Rejected"];
const STATES={"Pending Approval":"pending","Reserved":"reserved","Issued":"issued","Return Requested":"return","Available":"available","Rejected":"rejected"};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
const fmt=v=>v?String(v).slice(0,10).split("-").reverse().join("-"):"—";
const time=v=>v?new Date(v).toLocaleString("en-GB",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}):"—";
const stamp=()=>new Date().toISOString();
const pill=s=>'<span class="req-pill '+(STATES[s]||"")+'">'+esc(s)+'</span>';
const required='<span class="req-required" aria-label="required">*</span>';
const demoDisclaimer='<div class="req-preview" role="note"><b>UI preview only</b> · Sample data and demo numbers are stored in this browser. Do not enter real confidential information. No requests are sent to DCC yet.</div>';
const disclaimer=()=>live()?'<div class="notice"><b>DCC request service</b> · Requests are processed in the configured Supabase environment.</div>':demoDisclaimer;
const romanMonths=["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"];
const normalizeCode=value=>String(value??"").trim().toUpperCase();
const demoNumber=(seq,code,date)=>"DEMO-SLK-KTG1-GEN-ST-LTR-"+code+"-"+date.slice(0,4)+"-"+romanMonths[Number(date.slice(5,7))-1]+"-"+seq;
const makeId=()=>{let id;do{id="REQ-"+(globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)+Date.now()).replace(/-/g,"").slice(0,12).toUpperCase()}while(read().some(r=>r.id===id));return id};
const sampleDate=today(),sampleTime=stamp();
const event=(title,detail="",at=stamp())=>({title,detail,at});
function sample(id,department,type,subject,status,seq=null,extra={}){
 const base={id:"REQ-DEMO-"+id,name:"Sample employee",department,type,subject,date:sampleDate,whatsapp:"",status,created:sampleTime,seq,year:Number(sampleDate.slice(0,4)),letterCode:seq?"GEN":"",number:seq?demoNumber(seq,"GEN",sampleDate):"",history:[event("Request submitted","Sample employee",sampleTime)]};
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
const available=r=>live()?r.isAvailable===true:r.status==="Available"&&r.number&&!r.reusedBy&&r.year===Number(today().slice(0,4));
const activeNumber=r=>["Reserved","Issued","Return Requested"].includes(r.status)&&r.number;
function reserve(id,letterCode){
 return change(id,(r,records)=>{
  if(r.status!=="Pending Approval")throw Error("Only pending requests can be reserved.");
  const code=normalizeCode(letterCode);
  if(!/^[A-Z0-9]{1,12}$/.test(code))throw Error("Enter a letter code of 1–12 letters or digits.");
  const allocationDate=today(),year=Number(allocationDate.slice(0,4)),reusable=records.filter(x=>available(x)&&x.year===year&&!records.some(y=>y.id!==x.id&&activeNumber(y)&&y.year===year&&y.seq===x.seq)).sort((a,b)=>a.seq-b.seq)[0];
  if(reusable){
   r.seq=reusable.seq;r.year=year;r.number=demoNumber(r.seq,code,allocationDate);reusable.reusedBy=r.id;
   reusable.history.push(event("Number reused",reusable.number+" → "+r.number+" · Reassigned to "+r.id+" · Demo DCC admin"));
  }else{
   r.seq=Math.max(0,...records.filter(x=>x.year===year).map(x=>Number(x.seq)||0))+1;
   r.year=year;r.number=demoNumber(r.seq,code,allocationDate);
  }
  r.letterCode=code;r.allocatedAt=stamp();r.status="Reserved";r.history.push(event("Number reserved",r.number+(reusable?" · Reused from "+reusable.id:"")+" · Demo DCC admin"));
 });
}
function issued(id){return change(id,r=>{if(r.status!=="Reserved")throw Error("Only reserved numbers may be issued.");r.status="Issued";r.history.push(event("Document issued","Demo DCC admin"))})}
function rejectRequest(id,reason){return change(id,r=>{if(r.status!=="Pending Approval")throw Error("Only pending requests may be rejected.");r.status="Rejected";r.rejectReason=reason;r.history.push(event("Request rejected",reason+" · Demo DCC admin"))})}
function requestReturn(id,reason){return change(id,r=>{if(r.status!=="Reserved")throw Error("Only an unused reserved number can be returned. Issued numbers cannot be reused.");r.status="Return Requested";r.returnReason=reason;r.unusedConfirmed=true;r.history.push(event("Return requested",reason+" · Employee confirmed number was unused"))})}
function release(id){return change(id,r=>{if(r.status!=="Return Requested"||!r.unusedConfirmed)throw Error("An unused-number return request is required.");r.status="Available";r.history.push(event("Number released",r.number+" is available for reuse · Demo DCC admin"))})}
function declineReturn(id,reason){return change(id,r=>{if(r.status!=="Return Requested")throw Error("No active return request.");r.status="Reserved";r.unusedConfirmed=false;r.history.push(event("Return declined",reason+" · Demo DCC admin"))})}
const returnUrl=(id,token="")=>{
 const url=new URL("request.html",location.href);
 if(live()){if(!token)return "";url.hash=new URLSearchParams({return:id,token}).toString()}
 else url.searchParams.set("return",id);
 return url.href;
};
const noteFor=r=>{
 if(r.status==="Rejected")return "Hello "+r.name+", your letter number request "+r.id+" has been rejected. Reason: "+(r.rejectReason||"—")+".";
 const link=r.status==="Reserved"?returnUrl(r.id,r.returnToken):"";
 return "Hello "+r.name+", your letter number request "+r.id+(r.status==="Issued"?" has been marked as issued.":r.status==="Return Requested"?" is awaiting return approval.":" has been approved and a number has been reserved.")+"\n\nLetter number: "+r.number+"\nSubject: "+r.subject+"\nLetter date: "+fmt(r.date)+(link?"\n\nIf you do not use this reserved number, please submit a return request using this link:\n"+link:"")+"\n\nDCC · PLTU KALTENG-1"+(live()?"":" (UI preview)");
};
const normalizedPhone=v=>String(v||"").replace(/[^\d]/g,"").replace(/^0/,"62");
const waUrl=(r,msg)=>{let phone=normalizedPhone(r.whatsapp);return /^[1-9]\d{7,14}$/.test(phone)?"https://wa.me/"+phone+"?text="+encodeURIComponent(msg):""};
let turnstileLoad,turnstileAttempt=0;
function loadChallenge(){
 if(!turnstileLoad){
  const attempt=new Promise((resolve,reject)=>{
   const script=document.createElement("script"),callbackName="dccTurnstileLoaded"+(++turnstileAttempt);
   let settled=false;
   const timeout=setTimeout(()=>fail("Security verification is taking too long. Check your connection and retry."),45000);
   function finish(){settled=true;clearTimeout(timeout);delete window[callbackName]}
   function fail(message){if(settled)return;finish();script.remove();reject(Error(message))}
   // The script element's load event can fire before Cloudflare's API is ready.
   // Use Cloudflare's explicit API-ready callback rather than calling ready() on its bootstrap stub.
   window[callbackName]=()=>{
    if(settled)return;
    if(typeof window.turnstile?.render!=="function"){fail("Security verification could not initialize. Please retry.");return}
    finish();resolve();
   };
   script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload="+callbackName;
   script.async=true;
   script.onerror=()=>fail("Security verification could not load. Check your connection and retry.");
   document.head.appendChild(script);
  });
  turnstileLoad=attempt.catch(error=>{turnstileLoad=null;throw error});
 }
 return turnstileLoad;
}
function mountPublic(root){
 if(!API||API.mode()==="disabled"){root.innerHTML='<section class="req-card"><h2>Requests not available</h2><p>This service has not been activated for production yet. Please contact DCC directly.</p></section>';return}
 const hash=new URLSearchParams(location.hash.slice(1)),query=new URLSearchParams(location.search);
 let tab=(live()?hash.has("return"):query.has("return"))?"return":"new";
 let prefill=live()?hash.get("return")||"":query.get("return")||"",returnToken=live()?hash.get("token")||"":"";
 if(live()&&(hash.has("return")||hash.has("token"))){try{history.replaceState(null,"",location.pathname+location.search)}catch{}}
 let widget=null,challenge="",pending=false,generation=0,submittedKey="",submittedPayload="";
 const canReturn=()=>!live()||(/^[0-9a-f-]{36}$/i.test(prefill)&&/^[0-9a-f]{64}$/i.test(returnToken));
 function removeChallenge(){generation++;challenge="";if(widget!==null){try{window.turnstile?.remove(widget)}catch{}widget=null}}
 function widgetMarkup(){return live()?'<div id="req-challenge" aria-label="Security verification"></div><button class="req-button" type="button" id="req-challenge-retry" style="display:none" hidden>Retry security verification</button>':""}
 function setFormPending(value){
  pending=value;const b=root.querySelector('form button[type="submit"]');if(b)b.disabled=value||(live()&&!challenge);
  root.querySelectorAll("[data-req-tab]").forEach(x=>x.disabled=value);
 }
 async function setupChallenge(){
  if(!live()||!root.querySelector("form"))return;
  const current=++generation,container=root.querySelector("#req-challenge"),err=root.querySelector("#req-error"),retry=root.querySelector("#req-challenge-retry");
  const hideRetry=()=>{retry.hidden=true;retry.style.display="none"};
  const showRetry=message=>{if(current!==generation)return;challenge="";err.textContent=message;container.textContent="";retry.hidden=false;retry.style.display="";setFormPending(pending)};
  retry.onclick=()=>{if(pending)return;removeChallenge();void setupChallenge()};
  hideRetry();err.textContent="";container.textContent="Loading security verification…";setFormPending(pending);
  try{
   const cfg=API.config();await loadChallenge();if(current!==generation||!container.isConnected)return;
   container.textContent="";
   widget=window.turnstile.render(container,{sitekey:cfg.siteKey,action:"dcc_letter_"+(tab==="new"?"submit":"return"),
    callback:token=>{if(current===generation){challenge=token;err.textContent="";hideRetry();setFormPending(pending)}},
    "expired-callback":()=>{if(current===generation){challenge="";setFormPending(pending);try{window.turnstile.reset(widget)}catch{showRetry("Security verification has expired. Please retry.")}}},
    "error-callback":code=>showRetry("Security verification failed"+(/^\d{3,8}$/.test(String(code))?" (Cloudflare "+code+")":"")+". Check your connection or widget configuration and retry.")
   });
  }catch(e){showRetry(e.message)}
 }
 const newForm=()=>'<section class="req-card"><form class="req-form" id="req-submit">'+
 '<label>Full name '+required+'<input name="name" required maxlength="100" autocomplete="name" placeholder="Your name"></label>'+
 '<div class="req-form-grid"><label>Department '+required+'<input name="department" required maxlength="80" placeholder="e.g. Maintenance"></label><label>Letter type '+required+'<select name="type" required><option value="">Select letter type</option><option>Internal letter</option><option>Outgoing letter</option><option>Other</option></select></label></div>'+
 '<label>Subject '+required+'<textarea name="subject" required maxlength="250" placeholder="Enter the subject of the letter" rows="3"></textarea></label>'+
 '<div class="req-form-grid"><label>Letter date '+required+'<input type="date" name="date" required value="'+today()+'"></label><label>WhatsApp number '+required+'<input name="whatsapp" required type="tel" maxlength="22" autocomplete="tel" inputmode="tel" placeholder="e.g. +62 812…"></label></div>'+
 '<p class="req-note">DCC will review your request and reply via WhatsApp.'+(live()?" Your contact is used for this request.":" Submitting this preview does not send a real request.")+'</p>'+widgetMarkup()+'<div class="req-alert" role="alert" id="req-error"></div><button class="req-button req-primary" type="submit">Submit request</button></form></section>';
 const returnForm=()=>!canReturn()?'<section class="req-card"><h2>Use your DCC return link</h2><p>The individual return link sent by DCC is required to return an unused reservation. Contact DCC if you have lost it.</p></section>':'<section class="req-card"><form class="req-form" id="req-return">'+
 '<label>Request ID '+required+'<input name="id" required maxlength="40" value="'+esc(prefill)+'" placeholder="REQ-…" '+(live()?"readonly":"")+'></label>'+
 '<label>Reason for returning the number '+required+'<textarea name="reason" rows="3" required maxlength="400" placeholder="Explain why the letter was not used."></textarea></label>'+
 '<label class="req-check"><input type="checkbox" name="unused" required><span>I confirm that the reserved number has not been used on an official, signed, or distributed letter.</span></label>'+
 '<p class="req-note">DCC must approve the return before the number becomes available again. Issued numbers cannot be released.</p>'+widgetMarkup()+'<div class="req-alert" role="alert" id="req-error"></div><button class="req-button req-primary" type="submit">Submit return request</button></form></section>';
 function render(){
  removeChallenge();
  root.innerHTML='<h1 class="req-public-title">Letter Number Request</h1><p class="req-public-intro">Request a new letter number or return one that was reserved but never used. No DCC account is required.</p>'+disclaimer()+
  '<div class="req-tabs" role="tablist" aria-label="Request type"><button type="button" role="tab" data-req-tab="new" aria-selected="'+(tab==="new")+'">New request</button><button type="button" role="tab" data-req-tab="return" aria-selected="'+(tab==="return")+'">Return a number</button></div>'+(tab==="new"?newForm():returnForm());
  root.querySelectorAll("[data-req-tab]").forEach(b=>b.onclick=()=>{if(!pending){tab=b.dataset.reqTab;render()}});
  const form=root.querySelector("form");if(form){form.onsubmit=submit;setFormPending(false);void setupChallenge()}
 }
 function confirmation(r,returned,requesterName=""){
  removeChallenge();returnToken="";prefill="";submittedKey="";submittedPayload="";
  root.innerHTML=disclaimer()+'<section class="req-card req-confirm"><div class="req-confirm-icon" aria-hidden="true">✓</div><h1 class="req-public-title">'+(returned?"Return requested":"Request submitted")+'</h1><p class="req-public-intro">'+(returned?"Your return request is waiting for DCC approval. The number is not available for reuse yet.":"Your request is recorded and awaiting DCC approval. Keep this Request ID for reference.")+'</p><div class="req-ticket">'+(!returned&&requesterName?'<div class="req-ticket-requester"><span class="req-note">REQUESTER NAME</span><strong>'+esc(requesterName)+'</strong></div>':"")+'<span class="req-note">REQUEST ID</span><strong>'+esc(r.id)+'</strong>'+pill(r.status)+'</div><button class="req-button req-primary" id="req-again">Back to request form</button></section>';
  root.querySelector("#req-again").onclick=()=>{tab="new";render()};
 }
 async function submit(ev){
  ev.preventDefault();if(pending)return;
  const f=ev.target,values=Object.fromEntries(new FormData(f)),err=root.querySelector("#req-error");
  if(live()&&!challenge){err.textContent="Complete security verification first.";return}
  setFormPending(true);err.textContent="";
  try{
   if(f.id==="req-submit"){
    const v={name:values.name.trim(),department:values.department.trim(),type:values.type,subject:values.subject.trim(),date:values.date,whatsapp:values.whatsapp.trim()};
    if(!v.name||!v.department||!v.subject)throw Error("Please complete all required fields.");
    if(!/^[1-9]\d{7,14}$/.test(normalizedPhone(v.whatsapp)))throw Error("Enter a valid WhatsApp number including country code.");
    if(!/^\d{4}-\d{2}-\d{2}$/.test(v.date))throw Error("Select the letter date.");
    if(live()){
     const serialized=JSON.stringify(v);if(serialized!==submittedPayload||!submittedKey){submittedKey=crypto.randomUUID();submittedPayload=serialized}
     confirmation(await API.employee("submit",v,challenge,submittedKey),false,v.name);
    }else{const r={...v,id:makeId(),status:"Pending Approval",created:stamp(),history:[event("Request submitted",v.name)]};const records=read();records.unshift(r);write(records);confirmation(r,false,v.name)}
   }else{
    const reason=values.reason.trim(),id=values.id.trim();
    if(!reason||!values.unused)throw Error("A reason and confirmation of non-use are required.");
    if(live())confirmation(await API.employee("return",{id,reason,unused:true,token:returnToken},challenge),true);
    else confirmation(requestReturn(id.toUpperCase(),reason),true);
   }
  }catch(e){err.textContent=e.message;if(live()){challenge="";try{window.turnstile?.reset(widget)}catch{}}}
  finally{setFormPending(false);handleReturnFragment()}
 }
 // Opening a return link in a tab that is already on request.html is a
 // same-document hash navigation. Read the new token and clear it, too.
 function handleReturnFragment(){
  if(!live()||pending)return;
  const next=new URLSearchParams(location.hash.slice(1));
  if(!next.has("return")&&!next.has("token"))return;
  prefill=next.get("return")||"";returnToken=next.get("token")||"";tab="return";
  try{history.replaceState(null,"",location.pathname+location.search)}catch{}
  render();
 }
 window.addEventListener("hashchange",handleReturnFragment);
 render();
}
function mountAdmin(container,opts={}){
 if(!API||API.mode()==="disabled"){container.innerHTML='<section class="req-card"><h2>Requests not available</h2><p>This service has not been activated for production yet. Please contact DCC directly.</p></section>';return}
 const isLive=live(),cloud=window.DCCCloud,owner=isLive?cloud?.getUser()?.id:"demo";
 if(isLive&&(opts.standalone||!owner||!cloud?.isReady())){
  container.innerHTML='<section class="req-card"><h2>Sign in to DCC</h2><p>Only authorized letter request administrators can view live requests.</p><a class="req-link" href="index.html">Open DCC Workspace ↗</a></section>';return
 }
 if(container._reqMount?.owner===owner&&container.contains(container._reqMount.host))return;
 container._reqMount?.cleanup?.();
 const root=document.createElement("div");container.replaceChildren(root);
 const mount={owner,host:root,cleanup:null};container._reqMount=mount;
 const state={filter:"All statuses",search:"",selected:null,notice:""};
 const alive=()=>container._reqMount===mount&&container.contains(root)&&(!isLive||(cloud.isReady()&&cloud.getUser()?.id===owner));
 const client=()=>cloud?.getRequestClient?.();
 let recordsLive=[],detailLive=null,detailPending=null,detailError="",queueError="",loaded=!isLive,busy=false,dialogOpen=false,detailSerial=0;
 const rows=()=>isLive?recordsLive:read();
 async function loadDetail(id){
  if(!isLive||!id||!alive())return;
  const serial=++detailSerial;detailPending=id;detailError="";
  try{const d=await API.detail(client(),id);if(alive()&&serial===detailSerial&&state.selected===id){detailLive=d;detailPending=null;render()}}
  catch(err){if(alive()&&serial===detailSerial&&state.selected===id){detailLive=null;detailError=err.message;detailPending=null;render()}}
 }
 async function refresh(force=false){
  if(!isLive||!alive())return;
  if(busy){if(force){while(busy&&alive())await new Promise(r=>setTimeout(r,50));if(alive())return refresh(true)}return;}
  busy=true;queueError="";
  try{const all=await API.queue(client());if(!alive())return;recordsLive=all;loaded=true;detailLive=null;detailError="";detailPending=null;detailSerial++}
  catch(err){if(!alive())return;recordsLive=[];detailLive=null;loaded=true;queueError=err.message}
  finally{busy=false;if(alive())render()}
 }

 function visible(records){const search=state.search.trim().toLowerCase();return records.filter(r=>(state.filter==="All statuses"||r.status===state.filter)&&(state.filter!=="Available"||available(r))&&[r.id,r.subject,r.department,r.name,r.type,r.number].join(" ").toLowerCase().includes(search))}
 function stats(records){return STATUSES.slice(0,5).map(s=>{const count=s==="Available"?records.filter(available).length:records.filter(r=>r.status===s).length;return '<button type="button" class="req-stat '+(state.filter===s?"active":"")+'" data-req-filter="'+s+'" aria-pressed="'+(state.filter===s)+'"><span class="req-stat-label"><span class="req-dot '+STATES[s]+'"></span>'+s+'</span><strong>'+count+'</strong></button>'}).join("")}
 function list(records){return records.length?records.map(r=>'<button type="button" class="req-list-item" data-req-select="'+esc(r.id)+'" aria-pressed="'+(state.selected===r.id)+'"><span><span class="req-list-subject">'+esc(r.subject)+'</span><span class="req-list-meta">'+esc(r.department)+' · '+esc(r.type)+' · '+fmt(r.date)+'</span><span class="req-list-id">'+esc(r.id)+(r.number?" · "+esc(r.number):"")+'</span></span><span>'+pill(r.reusedBy?"Available":r.status)+(r.reusedBy?'<span class="req-list-id">Reused</span>':'<span class="req-chevron" aria-hidden="true">›</span>')+'</span></button>').join(""):'<div class="req-empty">No requests match this filter.</div>'}
 function detail(r){
  if(!r)return '<div class="req-card req-empty">Select a request to review its details.</div>';
  const items=[["Requester",r.name],["Department",r.department],["Letter type",r.type],...(r.letterCode?[["Letter code",r.letterCode]]:[]),["Letter date",fmt(r.date)],...(r.allocatedAt?[["Number reserved",time(r.allocatedAt)]]:[]),["WhatsApp",r.whatsapp||"Not provided (sample)"],["Submitted",time(r.created)]];
  const status=r.status,showMessage=["Reserved","Issued","Return Requested","Rejected"].includes(status),msg=noteFor(r);
  let actions="";
  if(status==="Pending Approval")actions='<button class="req-button req-danger" type="button" data-req-action="reject">Reject request</button><button class="req-button req-primary" type="button" data-req-action="reserve">Approve &amp; reserve</button>';
  if(status==="Reserved"){const link=returnUrl(r.id,r.returnToken);actions=(link?'<a class="req-button" href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">Return form ↗</a>':"")+'<button class="req-button req-primary" type="button" data-req-action="issue" '+(isLive&&!r.mdlReady?'disabled title="Install the MDL migration first"':"")+'>Mark as issued</button>'}
  if(isLive&&status==="Issued"&&r.mdlReady)actions=r.mdlRecordId?'<button class="req-button" type="button" data-req-action="view-mdl">View in Document Register ↗</button>':'<button class="req-button req-primary" type="button" data-req-action="sync-mdl">Register in MDL</button>';
  if(status==="Return Requested")actions='<button class="req-button" type="button" data-req-action="decline">Decline return</button><button class="req-button req-primary" type="button" data-req-action="release">Approve release</button>';
  const hint=status==="Pending Approval"?(isLive?"A letter number will be reserved only after DCC approves this request.":"A demo number will be reserved only after DCC approves this request."):status==="Reserved"?"Reserved for this request; not yet issued.":status==="Issued"?(isLive?(r.mdlRecordId?"Officially issued and recorded in Document Register. This number cannot be reused.":"Officially issued. This number cannot be reused."):"Officially used in the demo. This number cannot be reused."):status==="Return Requested"?"A return is awaiting approval. This number remains reserved.":status==="Available"?(r.reusedBy?"Previously released and already reassigned to "+r.reusedBy+".":(available(r)?"Released after non-use confirmation; available for reuse.":"Released; not currently eligible for reuse.")):"This request was rejected.";
  return '<section class="req-card req-detail"><div class="req-detail-top"><div><div class="req-detail-id">'+esc(r.id)+'</div><h2>'+esc(r.subject)+'</h2></div>'+pill(status)+'</div><dl class="req-detail-grid">'+items.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join("")+'</dl>'+
  '<div class="req-number-box"><div class="req-note">Letter number</div><strong>'+esc(r.number||"Not allocated")+'</strong><p class="req-note">'+esc(hint)+'</p></div>'+
  (r.returnReason&&["Return Requested","Available"].includes(status)?'<div class="req-return-note"><b>Return reason:</b> '+esc(r.returnReason)+'<br>Requester confirmed number was unused.</div>':"")+
  (r.rejectReason?'<div class="req-return-note"><b>Rejection reason:</b> '+esc(r.rejectReason)+'</div>':"")+
  (isLive&&["Reserved","Issued"].includes(status)&&!r.mdlReady?'<p class="req-alert">MDL integration is not installed. Ask DCC to complete the approved database migration.</p>':"")+
  (actions?'<div class="req-actions">'+actions+'</div>':"")+
  '<p class="req-live" role="status" id="req-admin-notice">'+esc(state.notice)+'</p>'+
  (showMessage?'<div class="req-section"><h3>WhatsApp reply</h3><p class="req-note">Edit the draft if needed. DCC sends it manually; nothing is sent automatically.</p><textarea class="req-message" aria-label="WhatsApp reply draft" id="req-msg" rows="6">'+esc(msg)+'</textarea><div class="req-actions"><button class="req-button" type="button" data-req-action="copy">Copy message</button><button class="req-button req-wa" type="button" data-req-action="whatsapp" '+(waUrl(r,msg)?"":"disabled title='No WhatsApp number'")+'>Open WhatsApp ↗</button></div></div>':"")+
  '<div class="req-section"><h3>Request history</h3><ol class="req-history">'+[...(r.history||[])].reverse().map(h=>'<li><strong>'+esc(h.title)+'</strong>'+esc(h.detail)+'<time>'+esc(time(h.at))+'</time></li>').join("")+'</ol></div></section>'
 }
 function render(focusSearch=false){
  if(!alive())return;
  if(isLive&&!loaded){root.innerHTML='<div class="req-admin">'+disclaimer()+'<section class="req-card"><h2>Loading requests…</h2></section></div>';return}
  if(isLive&&queueError){root.innerHTML='<div class="req-admin">'+disclaimer()+'<section class="req-card"><h2>Unable to load live requests</h2><p class="req-alert">'+esc(queueError)+'</p><button class="req-button" id="req-retry">Retry</button></section></div>';root.querySelector("#req-retry").onclick=()=>refresh();return}
  const records=rows(),results=visible(records);
  if(!results.some(r=>r.id===state.selected)){state.selected=results[0]?.id||null;detailLive=null;detailError="";detailPending=null;detailSerial++}
  const selected=results.find(r=>r.id===state.selected);
  let detailHTML=isLive?detail(null):detail(selected);
  if(isLive&&selected){
   if(detailLive?.id===selected.id)detailHTML=detail(detailLive);
   else if(detailError)detailHTML='<section class="req-card"><p class="req-alert">'+esc(detailError)+'</p><button class="req-button" id="req-detail-retry">Retry details</button></section>';
   else detailHTML='<section class="req-card"><p>Loading request details…</p></section>';
  }

  root.innerHTML='<div class="req-admin">'+disclaimer()+'<div class="req-stats">'+stats(records)+'</div><div class="req-admin-body"><section class="req-card req-queue"><div class="req-queue-head"><div class="req-queue-headline"><h2>Request queue</h2><span>'+results.length+' request'+(results.length===1?"":"s")+(isLive?' <button class="req-button" id="req-refresh">Refresh</button>':"")+'</span></div><div class="req-filters"><input class="req-search" id="req-search" aria-label="Search requests" placeholder="Search ID, subject, department…" value="'+esc(state.search)+'"><select id="req-filter" aria-label="Filter by status">'+["All statuses",...STATUSES].map(s=>'<option '+(state.filter===s?"selected":"")+'>'+esc(s)+'</option>').join("")+'</select></div></div><div class="req-list">'+list(results)+'</div></section><div id="req-detail">'+detailHTML+'</div></div><div class="req-bottom-note">'+(isLive?"Live queue · refreshed periodically when idle.":"Preview only · no live records are changed.")+'</div></div>';
  root.querySelectorAll("[data-req-filter]").forEach(b=>b.onclick=()=>{state.filter=state.filter===b.dataset.reqFilter?"All statuses":b.dataset.reqFilter;state.notice="";render()});
  root.querySelector("#req-filter").onchange=e=>{state.filter=e.target.value;state.notice="";render()};
  root.querySelector("#req-search").oninput=e=>{state.search=e.target.value;const p=e.target.selectionStart;render(true);root.querySelector("#req-search").setSelectionRange(p,p)};
  root.querySelectorAll("[data-req-select]").forEach(b=>b.onclick=()=>{state.selected=b.dataset.reqSelect;state.notice="";detailLive=null;detailError="";detailPending=null;detailSerial++;render();if(matchMedia("(max-width: 950px)").matches)root.querySelector("#req-detail").scrollIntoView({behavior:"smooth",block:"start"})});
  root.querySelectorAll("[data-req-action]").forEach(b=>b.onclick=()=>act(b.dataset.reqAction));
  if(focusSearch)root.querySelector("#req-search").focus();
  root.querySelector("#req-refresh")?.addEventListener("click",()=>refresh());
  root.querySelector("#req-detail-retry")?.addEventListener("click",()=>{detailError="";void loadDetail(state.selected)});
  root.querySelector("#req-msg")?.addEventListener("input",e=>e.target.dataset.dirty="true");
  if(isLive&&selected&&detailLive?.id!==selected.id&&!detailError&&detailPending!==selected.id)void loadDetail(selected.id);

 }
 function showNotice(s){state.notice=s;const p=root.querySelector("#req-admin-notice");if(p)p.textContent=s}
 function confirmAction(title,text,action,opts={}){
  const d=document.createElement("dialog");d.className="req-dialog";d.setAttribute("aria-label",title);
  d.innerHTML='<div class="between"><h2>'+esc(title)+'</h2><button type="button" class="req-button" data-cancel aria-label="Close">✕</button></div><p>'+esc(text)+'</p><form class="req-form">'+(opts.code?'<label>Letter code '+required+'<input name="letterCode" required maxlength="12" pattern="[A-Za-z0-9]{1,12}" placeholder="e.g. GOV or GEN" autocomplete="off"></label>':"")+(opts.reason?'<label>Reason '+required+'<textarea name="reason" required maxlength="400" rows="3"></textarea></label>':"")+(opts.confirm?'<label class="req-check"><input type="checkbox" name="confirmed" required><span>'+esc(opts.confirm)+'</span></label>':"")+'<div class="req-alert" role="alert"></div><div class="req-actions"><button type="button" class="req-button" data-cancel>Cancel</button><button class="req-button req-primary" type="submit">'+esc(opts.label||"Confirm")+'</button></div></form>';
  document.body.appendChild(d);dialogOpen=true;
  d.querySelectorAll("[data-cancel]").forEach(b=>b.onclick=()=>d.close());
  d.addEventListener("cancel",e=>{if(d.querySelector('[type="submit"]')?.disabled)e.preventDefault()});
  d.addEventListener("close",()=>{dialogOpen=false;d.remove()},{once:true});
  d.querySelector("form").onsubmit=async e=>{e.preventDefault();const form=e.target,submit=form.querySelector('[type="submit"]');if(submit.disabled)return;submit.disabled=true;
   try{const v=Object.fromEntries(new FormData(form));if(opts.reason&&!v.reason.trim())throw Error("Enter a reason.");if(opts.code){v.letterCode=normalizeCode(v.letterCode);if(!/^[A-Z0-9]{1,12}$/.test(v.letterCode))throw Error("Enter a letter code of 1–12 letters or digits.");}d.querySelectorAll("[data-cancel]").forEach(b=>b.disabled=true);await action(v);d.close()}
   catch(err){d.querySelector(".req-alert").textContent=err.message;submit.disabled=false;d.querySelectorAll("[data-cancel]").forEach(b=>b.disabled=false)}
  };
  d.showModal();
 }
 function after(r,msg){state.filter="All statuses";state.search="";state.selected=r.id;state.notice=msg;render()}
 async function mutate(cmd,r,params,demoFn,msg){
  if(isLive){await API.adminAction(client(),cmd,r.id,params);if(!alive())return;state.filter="All statuses";state.search="";state.selected=r.id;state.notice=msg;await refresh(true)}
  else after(demoFn(),msg);
 }
 async function act(cmd){
  const r=isLive?detailLive:byId(state.selected);if(!r||r.id!==state.selected)return;
  try{
   if(cmd==="reserve")confirmAction("Approve & reserve","Enter the letter code. The approval year and Roman month are assigned automatically; an eligible returned sequence from the same year is reused first.",v=>mutate("reserve",r,{p_letter_code:v.letterCode},()=>reserve(r.id,v.letterCode),"Reservation created. Review the WhatsApp draft."),{code:true,label:"Reserve number"});
   if(cmd==="issue"){if(isLive&&!r.mdlReady)throw Error("Install the MDL migration first.");confirmAction("Mark document as issued","Only mark as issued once the reserved number has actually been used on an official letter. Issued numbers cannot be reused."+(isLive?" The document will be registered in MDL in the same transaction.":""),()=>mutate("issue",r,{p_confirm_used:true},()=>issued(r.id),isLive?"Issued and registered in MDL.":"Marked as issued."),{confirm:"I confirm the letter number has been used officially.",label:"Mark as issued"});}
   if(cmd==="sync-mdl"&&isLive&&r.mdlReady&&!r.mdlRecordId)confirmAction("Register previously issued letter","Create an MDL entry for this previously issued letter. Its original issue history and number remain unchanged.",()=>mutate("syncMdl",r,{},()=>r,"Registered in MDL."),{confirm:"I confirm that this issued letter belongs in the Document Register.",label:"Register in MDL"});
   if(cmd==="view-mdl"&&isLive&&r.mdlRecordId)window.dispatchEvent(new CustomEvent("dcc-open-document",{detail:{docNo:r.number}}));
   if(cmd==="reject")confirmAction("Reject request","Provide a reason to include in the WhatsApp reply.",v=>mutate("reject",r,{p_reason:v.reason.trim()},()=>rejectRequest(r.id,v.reason.trim()),"Rejection recorded. A WhatsApp draft is ready."),{reason:true,label:"Reject request"});
   if(cmd==="release")confirmAction("Release reserved number","This will make the number eligible for reuse. The original request and its audit history remain visible.",()=>mutate("release",r,{p_confirm_unused:true},()=>release(r.id),"Number released."),{confirm:"I have verified that this number has never been used on an official letter.",label:"Release number"});
   if(cmd==="decline")confirmAction("Decline return","The number will remain reserved for the original request.",v=>mutate("decline",r,{p_reason:v.reason.trim()},()=>declineReturn(r.id,v.reason.trim()),"Return declined. Number remains reserved."),{reason:true,label:"Decline return"});
   if(cmd==="copy"){const message=root.querySelector("#req-msg").value;try{await navigator.clipboard.writeText(message);showNotice("Message copied.")}catch{const input=root.querySelector("#req-msg");input.focus();input.select();showNotice("Select and copy the message manually.")}}
   if(cmd==="whatsapp"){const url=waUrl(r,root.querySelector("#req-msg").value);if(url)window.open(url,"_blank","noopener,noreferrer")}
  }catch(e){showNotice(e.message)}
 }
 if(isLive){
  const timer=setInterval(()=>{if(!alive()){if(container._reqMount===mount&&container.contains(root)){root.replaceChildren();container._reqMount=null}clearInterval(timer);return}
   if(!document.hidden&&!dialogOpen&&!root.contains(document.activeElement)&&!root.querySelector("#req-msg[data-dirty=true]"))void refresh()
  },30000);
  mount.cleanup=()=>clearInterval(timer);render();void refresh();
 }else{
  const listener=e=>{if(!alive()){window.removeEventListener("storage",listener);return}if(e.key===KEY)render()};
  window.addEventListener("storage",listener);mount.cleanup=()=>window.removeEventListener("storage",listener);render();
 }

}
window.DCCRequests={mountPublic,mountAdmin};
})();

