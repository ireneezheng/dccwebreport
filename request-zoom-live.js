/* Live-only UI. No demo fallback, localStorage, employee-facing access links,
 * automated WhatsApp delivery, or actual Zoom/Outlook calendar calls. */
(function(){"use strict";
 const API=window.DCCZoomAPI,preview=window.DCCZoomPreview;
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
 const tomorrow=()=>new Date(Date.now()+86400000).toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
 const fmt=d=>String(d||"").split("-").reverse().join("-");
 const stamp=t=>new Date(t).toLocaleString("en-GB",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"})+" WIB";
 const schedule=r=>fmt(r.date)+" · "+r.start+"–"+r.end+" WIB";
 const states=["Pending Review","Revision Requested","Approved","Cancelled"],styles={"Pending Review":"pending","Revision Requested":"return","Approved":"issued","Cancelled":"rejected"};
 const badge=s=>'<span class="req-pill '+(styles[s]||"")+'">'+esc(s)+'</span>';
 const history=r=>'<ol class="req-history">'+[...(r.history||[])].reverse().map(h=>'<li><strong>'+esc(h.title)+'</strong>'+esc(h.actor)+(h.detail?" · "+esc(h.detail):"")+'<time>'+esc(stamp(h.at))+'</time></li>').join("")+'</ol>';
 const isStaging=window.DCC_REQUESTS_CONFIG?.approvedProjectUrl==="https://srhtwwuqxqbcsmmoxnfz.supabase.co";
 const banner='<div class="req-preview"><b>Zoom request service</b> · '+(isStaging?"Shared Supabase staging. Synthetic data only. ":"")+'Availability checks cover DCC bookings, not the external Zoom or Outlook calendars.</div>';
 const copy=async(value,notice)=>{try{await navigator.clipboard.writeText(value);notice.textContent="Copied."}catch{notice.textContent="Could not copy automatically. Select the text and copy it manually."}};
 const invitationText=r=>r.manualMeeting?[r.manualMeeting.joinUrl,"Meeting ID: "+r.manualMeeting.meetingId,r.manualMeeting.passcode?"Passcode: "+r.manualMeeting.passcode:""].filter(Boolean).join("\n"):"";
 const draft=r=>"Hello "+r.name+",\n\n"+({Approved:r.manualMeeting?"Your Zoom meeting request has been approved. Please find the meeting details below.":"Your Zoom meeting request has been approved. DCC will provide the meeting link separately.","Revision Requested":"Please contact DCC on WhatsApp to agree on a revised schedule. Reason: "+r.reason,Cancelled:"Your meeting request has been cancelled. Reason: "+r.reason,"Pending Review":"Your request has been received and is awaiting DCC review."}[r.status]||"")+"\nMeeting: "+r.title+"\nSchedule: "+schedule(r)+"\nTranslator: "+r.translator+"\nRecording: "+r.recording+(r.status==="Approved"&&r.manualMeeting?"\n\nJoin Zoom Meeting\n"+invitationText(r):"")+"\nReference: "+r.id+"\n\nDCC · PLTU KALTENG-1"+(isStaging?" (staging test)":"");
 let loader,attempt=0;
 function loadChallenge(){
  if(!loader){loader=new Promise((resolve,reject)=>{
   if(typeof window.turnstile?.render==="function"){resolve();return}
   const s=document.createElement("script"),name="dccZoomTurnstileLoaded"+(++attempt);let done=false;
   const timer=setTimeout(()=>fail("Security verification timed out. Retry."),45000);
   function finish(){done=true;clearTimeout(timer);delete window[name]}
   function fail(message){if(done)return;finish();s.remove();reject(Error(message))}
   window[name]=()=>{if(done)return;if(typeof window.turnstile?.render!=="function"){fail("Security verification could not initialize.");return}finish();resolve()};
   s.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload="+name;s.async=true;s.onerror=()=>fail("Security verification could not load. Retry.");document.head.appendChild(s);
  }).catch(e=>{loader=null;throw e})}return loader;
 }
 const field=(label,name,value="",type="text",max=100)=>'<label>'+label+' <span class="req-required">*</span><input type="'+type+'" name="'+name+'" value="'+esc(value)+'" maxlength="'+max+'" required'+(type==="date"?' min="'+today()+'"':"")+'></label>';
 const yesno=(name,value)=>'<select name="'+name+'" required><option value="">Select</option>'+["Yes","No"].map(v=>'<option'+(v===value?" selected":"")+'>'+v+'</option>').join("")+'</select>';
 const challengeMarkup='<div id="zoom-challenge" aria-label="Security verification"></div><button type="button" class="req-button" id="zoom-challenge-retry" hidden>Retry security verification</button><p id="zoom-error" class="req-alert" role="alert"></p>';
 function meetingFields(r={}){return field("Requester","name",r.name)+field("Department","department",r.department,"text",80)+field("Meeting title","title",r.title,"text",200)+field("Meeting date (WIB)","date",r.date||tomorrow(),"date")+'<div class="req-form-grid">'+field("Start time (WIB)","start",r.start,"time")+field("End time (WIB)","end",r.end,"time")+'</div><label>Participants <span class="req-required">*</span><textarea name="participants" required maxlength="400" rows="2">'+esc(r.participants||"")+'</textarea></label><div class="req-form-grid"><label>Translator required? <span class="req-required">*</span>'+yesno("translator",r.translator)+'</label><label>Recording required? <span class="req-required">*</span>'+yesno("recording",r.recording)+'</label></div>'+field("WhatsApp number","whatsapp",r.whatsapp,"tel",30)+'<label>Notes (optional)<textarea name="notes" maxlength="400" rows="2">'+esc(r.notes||"")+'</textarea></label>'}
 function mountPublic(root){
  if(!API||API.mode()==="disabled"){root.innerHTML='<section class="req-card"><h2>Requests not available</h2><p>This service has not been activated for production yet. Please contact DCC directly.</p></section>';return}
  if(API.mode()!=="live"){preview.mountPublic(root);return}
  // Old preview/test links are no longer needed. Never render their access code.
  if(location.hash){try{window.history.replaceState(null,"",location.pathname+location.search)}catch{}}
  let lastSubmit=null,pending=false,widget=null,challenge="",generation=0;
  const heading='<h1 class="req-public-title">Zoom Meeting Request</h1><p class="req-public-intro">Request a meeting schedule and tell DCC which support is needed.</p>'+banner;
  function removeChallenge(){generation++;challenge="";if(widget!==null){try{window.turnstile?.remove(widget)}catch{}widget=null}}
  function updatePending(){const b=root.querySelector("#zoom-form button[type=submit]");if(b)b.disabled=pending||!challenge;root.querySelectorAll("#zoom-form input,#zoom-form select,#zoom-form textarea").forEach(el=>el.disabled=pending)}
  async function setupChallenge(){
   const current=++generation,container=root.querySelector("#zoom-challenge"),error=root.querySelector("#zoom-error"),retry=root.querySelector("#zoom-challenge-retry");if(!container)return;
   const failed=msg=>{if(current!==generation)return;challenge="";error.textContent=msg;retry.hidden=false;updatePending()};
   retry.onclick=()=>{if(!pending){removeChallenge();setupChallenge()}};retry.hidden=true;container.textContent="Loading security verification…";updatePending();
   try{const cfg=API.config();await loadChallenge();if(current!==generation||!container.isConnected)return;container.textContent="";widget=window.turnstile.render(container,{sitekey:cfg.siteKey,action:"dcc_zoom_submit",callback:t=>{if(current===generation){challenge=t;retry.hidden=true;updatePending()}},"expired-callback":()=>{if(current===generation){challenge="";updatePending();try{window.turnstile.reset(widget)}catch{failed("Security verification expired. Retry.")}}},"error-callback":()=>failed("Security verification failed. Retry.")})}catch(e){failed(e.message)}
  }
  function render(){
   removeChallenge();lastSubmit=null;
   root.innerHTML=heading+'<section class="req-card"><form class="req-form" id="zoom-form">'+meetingFields()+'<p class="req-note">DCC will review your request and contact you through WhatsApp. No account or status link is needed. Use WIB for all schedules.'+(isStaging?' Use synthetic data in staging.':'')+'</p>'+challengeMarkup+'<p id="zoom-reference" class="req-note" hidden></p><button type="submit" class="req-button req-primary">Submit request</button></form></section>';
   root.querySelector("#zoom-form").onsubmit=submit;updatePending();setupChallenge();
  }
  async function submit(e){
   e.preventDefault();if(pending||!challenge)return;
   const error=root.querySelector("#zoom-error"),ref=root.querySelector("#zoom-reference"),fields=Object.fromEntries(new FormData(e.target));
   try{
    const data=preview.validate(fields);data.whatsapp=String(fields.whatsapp||"").trim().replace(/[^0-9]/g,"").replace(/^0/,"62");if(!/^[1-9][0-9]{7,14}$/.test(data.whatsapp))throw Error("Enter a valid WhatsApp number.");
    const serialized=JSON.stringify(data);
    if(lastSubmit&&lastSubmit.serialized!==serialized)throw Error("The previous attempt may have reached DCC. Retry with the same details, or contact DCC with the reference below before submitting another request.");
    if(!lastSubmit)lastSubmit={serialized,code:API.credentials()};
    ref.hidden=false;ref.textContent="Request reference: "+lastSubmit.code.id;
    pending=true;updatePending();error.textContent="";
    const record=await API.employee("submit",{...data,...lastSubmit.code},challenge);
    pending=false;removeChallenge();lastSubmit=null;
    root.innerHTML=heading+'<section class="req-card req-detail"><div class="req-ticket"><strong>Request received</strong>'+badge(record.status)+'</div><h2>'+esc(record.title)+'</h2><p>'+esc(schedule(record))+'</p><p>DCC will review your request and contact you through WhatsApp. No further action is required.</p><p class="req-note">Reference: '+esc(record.id)+'</p><button type="button" class="req-button req-primary" id="zoom-new">Submit another request</button></section>';
    root.querySelector("#zoom-new").onclick=render;
   }catch(err){pending=false;error.textContent=err.message;challenge="";updatePending();try{window.turnstile?.reset(widget)}catch{root.querySelector("#zoom-challenge-retry").hidden=false}}
  }
  render();
 }
 function mountAdmin(root){
  if(!API||API.mode()==="disabled"){root.innerHTML='<section class="req-card"><h2>Requests not available</h2><p>This service has not been activated for production yet. Please contact DCC directly.</p></section>';return}
  if(API.mode()!=="live"){preview.mountAdmin(root);return}
  const cloud=window.DCCCloud,owner=cloud?.getUser()?.id;
  if(root._zoomLiveCleanup){if(root._zoomLiveOwner===owner)return;root._zoomLiveCleanup()}
  if(!owner||!cloud?.getRequestClient?.()){root.innerHTML='<section class="req-card"><h2>Sign in to manage Zoom requests</h2><p>Live requests are available only in the authenticated DCC Workspace.</p><a class="req-button req-primary" href="index.html">Open DCC Workspace</a></section>';return}
  let rows=[],accounts=[],selected=null,detail=null,filter="All statuses",search="",notice="",error="",busy=false,loaded=false,settings=false,dead=false,dialog=null;
  const client=()=>{if(dead||cloud.getUser()?.id!==owner||!cloud.getRequestClient())throw Error("Your session has ended. Sign in again.");return cloud.getRequestClient()};
  function cleanup(){dead=true;clearInterval(timer);dialog?.close();root._zoomLiveCleanup=null;root._zoomLiveOwner=null}
  root._zoomLiveCleanup=cleanup;root._zoomLiveOwner=owner;
  const timer=setInterval(()=>{if(!root.isConnected||cloud.getUser()?.id!==owner){cleanup();return}if(!busy&&!dialog&&!settings&&!root.contains(document.activeElement))refresh(true)},15000);
  async function refresh(quiet=false){
   if(busy||dead)return;busy=true;if(!quiet){error="";render()}
   try{const c=client(),[r,a]=await Promise.all([API.queue(c),API.accounts(c)]);if(dead)return;rows=r;accounts=a;
    if(!rows.some(x=>x.id===selected))selected=visible()[0]?.id||null;
    detail=selected?await API.detail(c,selected):null;loaded=true;error="";
   }catch(e){if(!dead)error=e.message}finally{busy=false;if(!dead&&(!quiet||!root.contains(document.activeElement)||settings))render()}
  }
  function visible(){return rows.filter(r=>(filter==="All statuses"||r.status===filter)&&[r.id,r.title,r.name,r.department].join(" ").toLowerCase().includes(search.toLowerCase()))}
  async function select(id){if(busy||dead)return;selected=id;detail=null;busy=true;error="";notice="";render();try{detail=await API.detail(client(),id)}catch(e){error=e.message}finally{busy=false;if(!dead)render()}}
  function details(r){
   if(!r)return '<div class="req-card req-empty">'+(busy?"Loading request…":"Select a meeting request.")+'</div>';
   const free=API.freeAccounts(accounts,rows,r),items=[["Requester",r.name],["Department",r.department],["Meeting date",fmt(r.date)],["Time (WIB)",r.start+"–"+r.end],["Participants",r.participants],["Translator",r.translator],["Recording",r.recording],["WhatsApp",r.whatsapp],["Submitted",stamp(r.createdAt)]];
   return '<section class="req-card req-detail"><div class="req-detail-top"><div><div class="req-detail-id">'+esc(r.id)+'</div><h2>'+esc(r.title)+'</h2></div>'+badge(r.status)+'</div><dl class="req-detail-grid">'+items.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join("")+'</dl>'+
   (r.notes?'<div class="req-section"><h3>Notes</h3><p>'+esc(r.notes)+'</p></div>':"")+(r.reason?'<div class="req-return-note">'+esc(r.reason)+'</div>':"")+
   (r.status==="Pending Review"?'<div class="'+(free.length?"req-number-box":"req-return-note")+'"><strong>'+esc(free.length?free.length+" active account(s) available":"No active account available")+'</strong><p class="req-note">'+esc(free.map(x=>x.label).join(", ")||"Request a revision or adjust available accounts.")+' · Rechecked on approval.</p></div>':r.assignedLabel?'<div class="req-number-box"><strong>'+esc(r.assignedLabel)+'</strong><p class="req-note">'+(r.status==="Approved"?"Allocated in DCC. Create the meeting manually in this Zoom account, then paste the invitation below.":"Historical allocation")+'</p></div>':"")+
   '<div class="req-actions">'+(r.status==="Pending Review"?'<button type="button" class="req-button req-primary" data-zoom-action="approve" '+(busy||!free.length?"disabled":"")+'>Approve</button><button type="button" class="req-button" data-zoom-action="revise" '+(busy?"disabled":"")+'>Request revision</button>':"")+(["Pending Review","Revision Requested"].includes(r.status)?'<button type="button" class="req-button" data-zoom-action="schedule" '+(busy?"disabled":"")+'>Edit schedule</button>':"")+(r.status!=="Cancelled"?'<button type="button" class="req-button req-danger" data-zoom-action="cancel" '+(busy?"disabled":"")+'>Cancel request</button>':"")+'</div>'+
   (r.status==="Approved"?'<div class="req-section"><h3>Zoom invitation</h3><p class="req-note">Schedule the meeting manually in '+esc(r.assignedLabel||"the allocated account")+'. Copy its invitation or attendee join link here. DCC does not verify the external schedule.</p><form id="zoom-invitation-form" class="req-form"><label>Paste Zoom invitation or join link<textarea name="invitation" rows="4" maxlength="12000" required placeholder="https://us06web.zoom.us/j/…?pwd=…">'+esc(invitationText(r))+'</textarea></label><p class="req-alert" id="zoom-invitation-error" role="alert"></p><button type="submit" class="req-button req-primary" '+(busy?"disabled":"")+'>'+(r.manualMeeting?"Update Zoom invitation":"Save Zoom invitation")+'</button></form>'+(r.manualMeeting?'<div class="req-number-box"><strong>Invitation saved</strong><p class="req-note">Meeting ID: '+esc(r.manualMeeting.meetingId)+'</p></div>':"")+'</div>':r.status==="Cancelled"&&r.manualMeeting?'<div class="req-return-note" role="note">A Zoom invitation was saved previously. Cancel the actual meeting in Zoom manually.</div>':"")+
   '<div class="req-section"><h3>WhatsApp reply</h3><p class="req-note">Send manually using the WhatsApp account linked in this browser. Nothing is sent automatically.</p><textarea id="zoom-message" class="req-message" aria-label="WhatsApp reply draft">'+esc(draft(r))+'</textarea><div class="req-actions"><button class="req-button" type="button" id="zoom-copy-message">Copy message</button><button class="req-button req-primary" type="button" id="zoom-open-wa">Open WhatsApp ↗</button></div><p class="req-live" id="zoom-message-note" role="status"></p></div><div class="req-section"><h3>Request history</h3>'+history(r)+'</div></section>';
  }
  function accountForm(a={}){return '<form class="req-form zoom-account-form" data-account-id="'+esc(a.id||"")+'"><div class="req-form-grid"><label>Account label<input name="label" maxlength="80" required value="'+esc(a.label||"")+'" placeholder="e.g. Zoom Account 3"></label><label>Availability<select name="active"><option value="true" '+(a.active?"selected":"")+'>Active</option><option value="false" '+(!a.active?"selected":"")+'>Inactive</option></select></label></div><button class="req-button '+(!a.id?"req-primary":"")+'" type="submit" '+(busy?"disabled":"")+'>'+(!a.id?"Add account":"Save account")+'</button></form>'}
  function render({focus=false}={}){
   if(dead||!root.isConnected)return;
   const shown=visible(),r=detail?.id===selected?detail:null;
   root.innerHTML='<div class="req-admin">'+banner+'<div class="req-actions"><button type="button" class="req-button" id="zoom-refresh" '+(busy?"disabled":"")+'>Refresh</button><button type="button" class="req-button" id="zoom-settings" '+(busy?"disabled":"")+'>'+ (settings?"Back to requests":"Zoom Account Management")+'</button></div><p class="req-live" role="status">'+esc(notice)+'</p>'+(error?'<p class="req-alert" role="alert">'+esc(error)+'</p>':"")+
   (settings?'<section class="req-card req-detail"><h2>Zoom Account Management</h2><p class="req-note">These are DCC scheduling resources, not connected Zoom logins. Inactive accounts cannot receive new allocations; existing approvals are not cancelled.</p>'+accounts.map(accountForm).join('<hr>')+'<div class="req-section"><h3>Add another account</h3>'+accountForm()+'</div></section>':
   '<div class="zoom-stats req-stats">'+states.map(s=>'<button type="button" class="req-stat '+(filter===s?"active":"")+'" data-zoom-filter="'+esc(s)+'"><span class="req-stat-label"><span class="req-dot '+styles[s]+'"></span>'+esc(s)+'</span><strong>'+rows.filter(x=>x.status===s).length+'</strong></button>').join("")+'</div><div class="req-admin-body"><section class="req-card req-queue"><div class="req-queue-head"><div class="req-queue-headline"><h2>Meeting request queue</h2><span>'+shown.length+' requests</span></div><div class="req-filters"><input class="req-search" id="zoom-search" aria-label="Search meeting requests" placeholder="Search title, department..." value="'+esc(search)+'"><select id="zoom-filter" aria-label="Filter meeting requests">'+["All statuses",...states].map(s=>'<option '+(s===filter?"selected":"")+'>'+esc(s)+'</option>').join("")+'</select></div></div><div class="req-list">'+(shown.length?shown.map(x=>'<button type="button" class="req-list-item" data-zoom-select="'+esc(x.id)+'" aria-pressed="'+(x.id===selected)+'" '+(busy?"disabled":"")+'><span><span class="req-list-subject">'+esc(x.title)+'</span><span class="req-list-meta">'+esc(x.department+" · "+schedule(x))+'</span><span class="req-list-id">'+esc(x.id)+'</span></span>'+badge(x.status)+'</button>').join(""):'<div class="req-empty">'+(!loaded&&busy?"Loading requests…":!loaded?"Unable to load requests. Refresh to retry.":"No matching meetings.")+'</div>')+'</div></section>'+details(shown.some(x=>x.id===selected)?r:null)+'</div>')+'</div>';
   root.querySelector("#zoom-refresh").onclick=()=>refresh();
   root.querySelector("#zoom-settings").onclick=()=>{settings=!settings;notice="";render()};
   root.querySelectorAll(".zoom-account-form").forEach(f=>f.onsubmit=async e=>{e.preventDefault();if(busy)return;const d=Object.fromEntries(new FormData(f));busy=true;error="";notice="";try{await API.saveAccount(client(),f.dataset.accountId,d.label,d.active==="true");notice="Account settings saved."}catch(err){error=err.message;busy=false;render();return}busy=false;await refresh()});
   if(settings)return;
   root.querySelectorAll("[data-zoom-select]").forEach(b=>b.onclick=()=>select(b.dataset.zoomSelect));
   root.querySelectorAll("[data-zoom-filter]").forEach(b=>b.onclick=()=>{filter=filter===b.dataset.zoomFilter?"All statuses":b.dataset.zoomFilter;render()});
   root.querySelector("#zoom-filter").onchange=e=>{filter=e.target.value;render()};
   root.querySelector("#zoom-search").oninput=e=>{search=e.target.value;render({focus:true})};
   if(focus){const s=root.querySelector("#zoom-search");s.focus();s.setSelectionRange(s.value.length,s.value.length)}
   root.querySelectorAll("[data-zoom-action]").forEach(b=>b.onclick=()=>confirm(r,b.dataset.zoomAction));
   root.querySelector("#zoom-invitation-form")?.addEventListener("submit",async e=>{e.preventDefault();if(busy||!r)return;const f=e.target,err=f.querySelector("#zoom-invitation-error"),btn=f.querySelector("button[type=submit]");try{const invitation=API.parseInvitation(new FormData(f).get("invitation"));busy=true;btn.disabled=true;detail=await API.saveInvitation(client(),r,invitation);notice="Zoom invitation saved.";busy=false;await refresh()}catch(error){busy=false;btn.disabled=false;err.textContent=error.message}});
   root.querySelector("#zoom-copy-message")?.addEventListener("click",()=>copy(root.querySelector("#zoom-message").value,root.querySelector("#zoom-message-note")));
   root.querySelector("#zoom-open-wa")?.addEventListener("click",()=>{if(!/^[1-9][0-9]{7,14}$/.test(r.whatsapp))return;window.open("https://wa.me/"+r.whatsapp+"?text="+encodeURIComponent(root.querySelector("#zoom-message").value),"_blank","noopener,noreferrer")});
  }
  function confirm(r,operation){
   if(busy||dialog||!r)return;const label={approve:"Approve meeting",revise:"Request revision",cancel:"Cancel meeting request",schedule:"Save revised schedule"}[operation];const d=document.createElement("dialog");dialog=d;d.className="req-dialog";d.setAttribute("aria-label",label);d.innerHTML='<h2>'+label+'</h2><p class="req-note">Updates DCC scheduling only. No external meeting or message is created or cancelled.</p><form class="req-form">'+(operation==="schedule"?'<p class="req-note">Enter the schedule agreed with the requester via WhatsApp. DCC will review the updated request before approval.</p>'+field("Meeting date (WIB)","date",r.date,"date")+'<div class="req-form-grid">'+field("Start time (WIB)","start",r.start,"time")+field("End time (WIB)","end",r.end,"time")+'</div>':"")+(operation==="approve"?"":'<label>Reason <span class="req-required">*</span><textarea name="reason" required maxlength="400"></textarea></label>')+'<p class="req-alert" role="alert"></p><div class="req-actions"><button type="button" class="req-button" data-close>Back</button><button type="submit" class="req-button req-primary">'+label+'</button></div></form>';document.body.appendChild(d);d.querySelector("[data-close]").onclick=()=>{if(!busy)d.close()};d.addEventListener("cancel",e=>{if(busy)e.preventDefault()});d.addEventListener("close",()=>{d.remove();dialog=null},{once:true});
   d.querySelector("form").onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;const btn=d.querySelector("button[type=submit]");btn.disabled=true;try{const data=Object.fromEntries(new FormData(e.target));detail=operation==="schedule"?await API.reviseSchedule(client(),r,data,data.reason):await API.action(client(),r,operation,data.reason||"");if(dead)return;notice="Request updated.";filter="All statuses";d.close();busy=false;await refresh()}catch(err){busy=false;if(!dead){d.querySelector(".req-alert").textContent=err.message;btn.disabled=false}}};
   d.showModal();
  }
  refresh();
 }
 function unmountAdmin(root){root._zoomLiveCleanup?.();preview.unmountAdmin(root)}
 window.DCCZoom={mountPublic,mountAdmin,unmountAdmin,mode:API.mode};
 if(API.mode()==="live"){document.querySelectorAll(".req-service-switch .req-preview-label").forEach(e=>e.remove());document.title=document.title.replace(" Preview","")}
})();
