/* Zoom Meeting Request — isolated, synthetic UI preview. Never calls Zoom, Outlook,
 * WhatsApp, Supabase, or the Letter Request store. */
(function(factory){
 const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else window.DCCZoomPreview=api;
})(function(){"use strict";
 const KEY="dcc-zoom-request-demo-v1",STATUSES=["Pending Review","Revision Requested","Approved","Cancelled"];
 const styles={"Pending Review":"pending","Revision Requested":"return","Approved":"issued","Cancelled":"rejected"};
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const day=(now=new Date())=>now.toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
 const tomorrow=()=>new Date(Date.now()+86400000).toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
 const fmt=d=>d?String(d).split("-").reverse().join("-"):"—";
 const ts=t=>new Date(t).toLocaleString("en-GB",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
 const dateValid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d+"T00:00:00Z").toISOString().slice(0,10)===d;
 const timeValid=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
 const clean=(v,max,label)=>{const s=String(v??"").trim();if(!s||s.length>max)throw Error(label+" is required (max "+max+" characters).");return s};
 function validate(raw,now=new Date()){
  const r={name:clean(raw.name,100,"Requester"),department:clean(raw.department,80,"Department"),title:clean(raw.title,200,"Meeting title"),date:String(raw.date||""),start:String(raw.start||""),end:String(raw.end||""),participants:clean(raw.participants,400,"Participants"),translator:String(raw.translator||""),recording:String(raw.recording||""),notes:String(raw.notes||"").trim()};
  if(!dateValid(r.date)||r.date<day(now))throw Error("Select a valid meeting date, today or later (WIB).");
  if(!timeValid(r.start)||!timeValid(r.end)||r.start>=r.end)throw Error("End time must be after start time on the same date.");
  if(!["Yes","No"].includes(r.translator)||!["Yes","No"].includes(r.recording))throw Error("Select translator and recording requirements.");
  if(r.notes.length>400)throw Error("Notes must be 400 characters or fewer.");
  return r;
 }
 const event=(title,actor,at,detail="")=>({title,actor,at:new Date(at).toISOString(),detail});
 function create(raw,id,now=new Date()){
  const r=validate(raw,now);return {...r,id,status:"Pending Review",createdAt:new Date(now).toISOString(),updatedAt:new Date(now).toISOString(),history:[event("Submitted",r.name,now)]};
 }
 function conflicts(records,r){return records.filter(x=>x.id!==r.id&&x.status==="Approved"&&x.date===r.date&&x.start<r.end&&r.start<x.end)}
 function transition(records,id,action,{reason="",actor="Demo DCC administrator",now=new Date()}={}){
  const r=records.find(x=>x.id===id);if(!r)throw Error("Demo meeting not found.");
  const note=String(reason).trim();let status,title;
  if(action==="approve"){
   if(r.status!=="Pending Review")throw Error("Only pending requests may be approved.");
   if(conflicts(records,r).length)throw Error("This time overlaps another approved demo meeting. Request a revision first.");
   if(r.date<day(now))throw Error("The requested meeting date has passed. Request a revision.");
   status="Approved";title="Approved";
  }else if(action==="revise"){
   if(r.status!=="Pending Review")throw Error("Only pending requests may be revised.");
   if(!note||note.length>400)throw Error("A revision reason is required (max 400 characters).");
   status="Revision Requested";title="Revision requested";
  }else if(action==="cancel"){
   if(r.status==="Cancelled")throw Error("This request is already cancelled.");
   if(!note||note.length>400)throw Error("A cancellation reason is required (max 400 characters).");
   status="Cancelled";title="Cancelled";
  }else throw Error("Unknown meeting action.");
  return records.map(x=>x.id===id?{...x,status,reason:note,updatedAt:new Date(now).toISOString(),history:[...x.history,event(title,actor,now,note)]}:x);
 }
 function resubmit(records,id,raw,now=new Date()){
  const r=records.find(x=>x.id===id);if(!r||r.status!=="Revision Requested")throw Error("Only requests marked for revision can be resubmitted.");
  const value=validate(raw,now);
  return records.map(x=>x.id===id?{...x,...value,status:"Pending Review",reason:"",updatedAt:new Date(now).toISOString(),history:[...x.history,event("Resubmitted",value.name,now)]}:x);
 }
 const sample=(id,title,start,end,dep,status,reason="")=>{const now=new Date(),r=create({name:"Sample employee",department:dep,title,date:tomorrow(),start,end,participants:"Demo participants",translator:"No",recording:"Yes",notes:"Synthetic data only"},id,now);return {...r,status,reason,history:status==="Pending Review"?r.history:[...r.history,event(status,"Demo DCC administrator",now,reason)]}};
 function seeds(){return [sample("Z-DEMO-003","Weekly maintenance coordination","11:00","12:00","Maintenance","Pending Review"),sample("Z-DEMO-002","Daily coordination meeting","09:00","10:00","Operation","Approved"),sample("Z-DEMO-001","Technical clarification","14:00","15:00","Technical","Revision Requested","Please confirm participants.")]}
 let cache;
 function load(){try{const raw=localStorage.getItem(KEY);if(raw){const parsed=JSON.parse(raw);if(Array.isArray(parsed))return parsed}}catch{}if(!cache){cache=seeds();save(cache)}return JSON.parse(JSON.stringify(cache))}
 function save(rows){cache=JSON.parse(JSON.stringify(rows));try{localStorage.setItem(KEY,JSON.stringify(rows))}catch{}}
 const badge=s=>'<span class="req-pill '+(styles[s]||"")+'">'+esc(s)+'</span>';
 const preview='<div class="req-preview" role="note"><b>Zoom preview only</b> · Synthetic data only. Requests stay in this browser. No real meeting, calendar event, or WhatsApp message is created.</div>';
 const select=(name,value)=>'<select name="'+name+'" required><option value="">Select</option>'+["Yes","No"].map(v=>'<option'+(v===value?' selected':'')+'>'+v+'</option>').join("")+'</select>';
 const field=(label,name,value="",type="text",max=100)=>'<label>'+label+' <span class="req-required">*</span><input type="'+type+'" name="'+name+'" value="'+esc(value)+'" maxlength="'+max+'" required'+(type==="date"?' min="'+day()+'"':"")+'></label>';
 const history=r=>'<ol class="req-history">'+[...r.history].reverse().map(h=>'<li><strong>'+esc(h.title)+'</strong>'+esc(h.actor)+(h.detail?' · '+esc(h.detail):"")+'<time>'+esc(ts(h.at))+' WIB</time></li>').join("")+'</ol>';
 const schedule=r=>fmt(r.date)+" · "+r.start+"–"+r.end+" WIB";
 const draft=r=>{const lead=r.status==="Approved"?"Your Zoom meeting request has been approved. Meeting link will be provided by DCC.":r.status==="Revision Requested"?"Please revise your request. Reason: "+r.reason:r.status==="Cancelled"?"Your meeting request has been cancelled. Reason: "+r.reason:"Your request has been received and is awaiting DCC review.";return "Hello "+r.name+",\n\n"+lead+"\nMeeting: "+r.title+"\nSchedule: "+schedule(r)+"\nTranslator: "+r.translator+"\nRecording: "+r.recording+"\nReference: "+r.id+"\n\nDCC · PLTU KALTENG-1 (preview only)"};
 function publicForm(r){r=r||{};return '<section class="req-card"><form class="req-form" id="zoom-form">'+
 field("Requester","name",r.name)+field("Department","department",r.department,"text",80)+field("Meeting title","title",r.title,"text",200)+
 field("Meeting date (WIB)","date",r.date||tomorrow(),"date")+'<div class="req-form-grid">'+field("Start time (WIB)","start",r.start||"","time")+field("End time (WIB)","end",r.end||"","time")+'</div>'+
 '<label>Participants <span class="req-required">*</span><textarea name="participants" maxlength="400" required rows="2" placeholder="Example: Maintenance and Technical teams">'+esc(r.participants||"")+'</textarea></label>'+
 '<div class="req-form-grid"><label>Translator required? <span class="req-required">*</span>'+select("translator",r.translator)+'</label><label>Recording required? <span class="req-required">*</span>'+select("recording",r.recording)+'</label></div>'+
 '<label>Notes (optional)<textarea name="notes" maxlength="400" rows="2" placeholder="Additional demo requirements">'+esc(r.notes||"")+'</textarea></label><p class="req-note">Scheduling uses Jakarta time (WIB). Enter fictitious information only.</p><p class="req-alert" id="zoom-error" role="alert"></p><button class="req-button req-primary" type="submit">'+(r.id?"Resubmit demo request":"Submit demo request")+'</button></form></section>'}
 function mountPublic(root){
  let selected=null,editing=null,view="new";
  function render(){
   const rows=load(),r=rows.find(x=>x.id===selected);
   root.innerHTML='<h1 class="req-public-title">Zoom Meeting Request</h1><p class="req-public-intro">Request a meeting schedule and tell DCC which support is needed.</p>'+preview+
    '<div class="req-tabs" role="tablist" aria-label="Zoom preview views"><button type="button" role="tab" data-zoom-view="new" aria-selected="'+(view==="new")+'">New request</button><button type="button" role="tab" data-zoom-view="status" aria-selected="'+(view==="status")+'">Demo request status</button></div>'+
    (view==="new"?publicForm(null):editing?'<div class="req-return-note"><b>Revision requested:</b> '+esc(r?.reason)+'</div>'+publicForm(r):
     '<section class="req-card"><label class="req-note" for="zoom-status-select">Choose a demo request</label><select class="req-search" id="zoom-status-select"><option value="">Choose request</option>'+rows.map(x=>'<option value="'+esc(x.id)+'" '+(x.id===selected?"selected":"")+'>'+esc(x.title+" · "+x.id)+'</option>').join("")+'</select>'+(r?'<div class="req-ticket"><span class="req-note">DEMO REQUEST ID</span><strong>'+esc(r.id)+'</strong>'+badge(r.status)+'</div><h2>'+esc(r.title)+'</h2><p>'+esc(schedule(r))+'</p>'+(r.reason?'<div class="req-return-note">'+esc(r.reason)+'</div>':"")+'<p class="req-note">'+esc(draft(r).split("\n\n")[1]||"")+'</p>'+(r.status==="Revision Requested"?'<button class="req-button req-primary" type="button" id="zoom-revise">Edit and resubmit</button>':"")+'<div class="req-section"><h3>Request history</h3>'+history(r)+'</div>':'<p class="req-note">Select a request to see its current preview status.</p>')+'</section>');
   root.querySelectorAll("[data-zoom-view]").forEach(b=>b.onclick=()=>{view=b.dataset.zoomView;editing=null;render()});
   const sel=root.querySelector("#zoom-status-select");if(sel)sel.onchange=()=>{selected=sel.value;editing=null;render()};
   root.querySelector("#zoom-revise")?.addEventListener("click",()=>{editing=selected;render()});
   root.querySelector("#zoom-form")?.addEventListener("submit",e=>{e.preventDefault();try{const payload=Object.fromEntries(new FormData(e.target)),records=load();if(editing){save(resubmit(records,editing,payload));selected=editing}else{const id="Z-DEMO-"+crypto.randomUUID().slice(0,8).toUpperCase();save([create(payload,id),...records]);selected=id}editing=null;view="status";render()}catch(err){root.querySelector("#zoom-error").textContent=err.message}});
  }
  function update(e){if(!root.isConnected){window.removeEventListener("storage",update);return}if(e.key===KEY&&view==="status"&&!editing)render()}
  window.addEventListener("storage",update);render();
 }
 function unmountAdmin(root){root._zoomCleanup?.();root._zoomCleanup=null;root._zoomMounted=false}
 function mountAdmin(root){
  if(root._zoomMounted)return;root._zoomMounted=true;
  let selected=null,filter="All statuses",search="",notice="",dialog=null;
  const listRow=r=>'<button type="button" class="req-list-item" data-zoom-select="'+esc(r.id)+'" aria-pressed="'+(r.id===selected)+'"><span><span class="req-list-subject">'+esc(r.title)+'</span><span class="req-list-meta">'+esc(r.department+" · "+schedule(r))+'</span><span class="req-list-id">'+esc(r.id)+'</span></span>'+badge(r.status)+'</button>';
  function details(r,rows){
   if(!r)return '<div class="req-card req-empty">Select a meeting request.</div>';
   const clash=conflicts(rows,r),items=[["Requester",r.name],["Department",r.department],["Meeting date",fmt(r.date)],["Time (WIB)",r.start+"–"+r.end],["Participants",r.participants],["Translator",r.translator],["Recording",r.recording],["Submitted",ts(r.createdAt)+" WIB"]];
   return '<section class="req-card req-detail"><div class="req-detail-top"><div><div class="req-detail-id">'+esc(r.id)+'</div><h2>'+esc(r.title)+'</h2></div>'+badge(r.status)+'</div><dl class="req-detail-grid">'+items.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join("")+'</dl>'+
   (r.notes?'<div class="req-section"><h3>Notes</h3><p>'+esc(r.notes)+'</p></div>':"")+
   (clash.length&&r.status==="Pending Review"?'<div class="req-return-note" role="alert"><b>Schedule conflict (preview)</b><br>'+clash.map(x=>esc(x.title+" · "+x.start+"–"+x.end+" WIB")).join("<br>")+'<p class="req-note">Request a revision. This only checks approved demo meetings, not Zoom or Outlook.</p></div>':r.status==="Pending Review"?'<div class="req-number-box"><strong>No demo schedule conflict</strong><p class="req-note">Actual Zoom and Outlook calendars are not connected.</p></div>':"")+
   (r.reason?'<div class="req-return-note">'+esc(r.reason)+'</div>':"")+
   '<div class="req-actions">'+(r.status==="Pending Review"?'<button type="button" class="req-button req-primary" data-zoom-action="approve" '+(clash.length?"disabled":"")+'>Approve</button><button type="button" class="req-button" data-zoom-action="revise">Request revision</button>':"")+(r.status!=="Cancelled"?'<button type="button" class="req-button req-danger" data-zoom-action="cancel">Cancel request</button>':"")+'</div>'+
   (r.status==="Approved"?'<div class="req-number-box"><strong>Meeting approved (demo)</strong><p class="req-note">Zoom link and Outlook event are not generated in this preview.</p></div>':"")+
   '<p class="req-live" role="status">'+esc(notice)+'</p><div class="req-section"><h3>WhatsApp reply preview</h3><textarea class="req-message" aria-label="Demo reply draft" readonly>'+esc(draft(r))+'</textarea><p class="req-note">No message is sent. Working-hours and duty-admin routing will be configured with the backend.</p></div><div class="req-section"><h3>Request history</h3>'+history(r)+'</div></section>';
  }
  function render({focus=false}={}){
   if(!root.isConnected)return;const rows=load(),visible=rows.filter(r=>(filter==="All statuses"||r.status===filter)&&[r.title,r.name,r.department,r.id].join(" ").toLowerCase().includes(search.toLowerCase()));if(!visible.some(x=>x.id===selected))selected=visible[0]?.id||null;const r=visible.find(x=>x.id===selected);
   root.innerHTML='<div class="req-admin">'+preview+'<div class="zoom-stats req-stats">'+STATUSES.map(s=>'<button type="button" class="req-stat '+(filter===s?"active":"")+'" data-zoom-filter="'+esc(s)+'"><span class="req-stat-label"><span class="req-dot '+styles[s]+'"></span>'+esc(s)+'</span><strong>'+rows.filter(x=>x.status===s).length+'</strong></button>').join("")+'</div><div class="req-admin-body"><section class="req-card req-queue"><div class="req-queue-head"><div class="req-queue-headline"><h2>Meeting request queue</h2><span>'+visible.length+' requests</span></div><div class="req-filters"><input class="req-search" id="zoom-search" aria-label="Search meeting requests" placeholder="Search title, department..." value="'+esc(search)+'"><select id="zoom-filter" aria-label="Filter meeting requests">'+["All statuses",...STATUSES].map(s=>'<option '+(s===filter?"selected":"")+'>'+esc(s)+'</option>').join("")+'</select></div></div><div class="req-list">'+(visible.length?visible.map(listRow).join(""):'<div class="req-empty">No matching demo meetings.</div>')+'</div></section>'+details(r,rows)+'</div></div>';
   root.querySelectorAll("[data-zoom-select]").forEach(b=>b.onclick=()=>{notice="";selected=b.dataset.zoomSelect;render()});root.querySelectorAll("[data-zoom-filter]").forEach(b=>b.onclick=()=>{filter=filter===b.dataset.zoomFilter?"All statuses":b.dataset.zoomFilter;render()});root.querySelector("#zoom-filter").onchange=e=>{filter=e.target.value;render()};root.querySelector("#zoom-search").oninput=e=>{search=e.target.value;render({focus:true})};if(focus){const s=root.querySelector("#zoom-search");s.focus();s.setSelectionRange(s.value.length,s.value.length)}
   root.querySelectorAll("[data-zoom-action]").forEach(b=>b.onclick=()=>confirm(r,b.dataset.zoomAction));
  }
  function confirm(r,action){
   if(dialog)return;const title={approve:"Approve meeting",revise:"Request revision",cancel:"Cancel meeting request"}[action];dialog=document.createElement("dialog");dialog.className="req-dialog";dialog.setAttribute("aria-label",title);dialog.innerHTML='<h2>'+title+'</h2><p class="req-note">Demo only. This does not create or cancel a real meeting.</p><form class="req-form">'+(action==="approve"?"":'<label>Reason <span class="req-required">*</span><textarea name="reason" required maxlength="400"></textarea></label>')+'<p class="req-alert" role="alert"></p><div class="req-actions"><button class="req-button" type="button" data-close>Back</button><button class="req-button req-primary" type="submit">'+title+'</button></div></form>';document.body.appendChild(dialog);const d=dialog;d.querySelector("[data-close]").onclick=()=>d.close();d.addEventListener("close",()=>{d.remove();dialog=null},{once:true});d.querySelector("form").onsubmit=e=>{e.preventDefault();try{save(transition(load(),r.id,action,{reason:new FormData(e.target).get("reason")||""}));filter="All statuses";notice="Demo meeting updated.";d.close();render()}catch(err){d.querySelector(".req-alert").textContent=err.message}};d.showModal();
  }
  const update=e=>{if(!root.isConnected){unmountAdmin(root);return}if(e.key===KEY&&!dialog)render()};
  window.addEventListener("storage",update);root._zoomCleanup=()=>{window.removeEventListener("storage",update);if(dialog){dialog.close();dialog=null}};render();
 }
 return {validate,create,conflicts,transition,resubmit,mountPublic,mountAdmin,unmountAdmin};
});
