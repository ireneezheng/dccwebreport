/* Live-only UI. No demo fallback, localStorage, credentials in query strings,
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
 const banner='<div class="req-preview"><b>Zoom request service</b> · Shared Supabase staging. Synthetic data only. Availability checks cover DCC bookings, not the external Zoom or Outlook calendars.</div>';
 const copy=async(value,notice)=>{try{await navigator.clipboard.writeText(value);notice.textContent="Copied."}catch{notice.textContent="Could not copy automatically. Select the text and copy it manually."}};
 const draft=r=>"Hello "+r.name+",\n\n"+({Approved:"Your Zoom meeting request has been approved. DCC will provide the meeting link separately.","Revision Requested":"Please revise your request using the private status link you saved. Reason: "+r.reason,Cancelled:"Your meeting request has been cancelled. Reason: "+r.reason,"Pending Review":"Your request has been received and is awaiting DCC review."}[r.status]||"")+"\nMeeting: "+r.title+"\nSchedule: "+schedule(r)+"\nTranslator: "+r.translator+"\nRecording: "+r.recording+"\nReference: "+r.id+"\n\nDCC · PLTU KALTENG-1 (staging test)";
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
  if(API.mode()!=="live"){preview.mountPublic(root);return}
  const base=location.href.split("#")[0].split("?")[0];
  let code=API.parseLink(location.href,base),lastSubmit=null,record=null,view=code?"status":"new",editing=false,pending=false,widget=null,challenge="",generation=0;
  if(location.hash){try{window.history.replaceState(null,"",location.pathname+location.search)}catch{}}
  const privateBox=()=>code?'<section class="req-card req-section"><h3>Private status link</h3><p class="req-note">Save this link to check or revise your request later. Anyone with it can access this request; do not share it with others. DCC cannot recover the secret.</p><textarea id="zoom-private-link" class="req-message" readonly rows="2" aria-label="Private status link">'+esc(API.privateLink(code,base))+'</textarea><button type="button" class="req-button" id="zoom-copy-link">Copy private link</button><p id="zoom-copy-note" class="req-live" role="status"></p></section>':"";
  function removeChallenge(){generation++;challenge="";if(widget!==null){try{window.turnstile?.remove(widget)}catch{}widget=null}}
  function updatePending(){root.querySelectorAll("[data-zoom-tab]").forEach(b=>b.disabled=pending);const b=root.querySelector("#zoom-form button[type=submit]");if(b)b.disabled=pending||!challenge;const edit=root.querySelector("#zoom-edit");if(edit)edit.disabled=pending}
  async function setupChallenge(action){
   const current=++generation,container=root.querySelector("#zoom-challenge"),error=root.querySelector("#zoom-error"),retry=root.querySelector("#zoom-challenge-retry");if(!container)return;
   const failed=msg=>{if(current!==generation)return;challenge="";error.textContent=msg;retry.hidden=false;updatePending()};
   retry.onclick=()=>{if(!pending){removeChallenge();setupChallenge(action)}};retry.hidden=true;container.textContent="Loading security verification…";updatePending();
   try{const cfg=API.config();await loadChallenge();if(current!==generation||!container.isConnected)return;container.textContent="";widget=window.turnstile.render(container,{sitekey:cfg.siteKey,action:"dcc_zoom_"+action,callback:t=>{if(current===generation){challenge=t;retry.hidden=true;updatePending()}},"expired-callback":()=>{if(current===generation){challenge="";updatePending();try{window.turnstile.reset(widget)}catch{failed("Security verification expired. Retry.")}}},"error-callback":()=>failed("Security verification failed. Retry.")})}catch(e){failed(e.message)}
  }
  function render(){
   removeChallenge();const action=view==="new"?"submit":editing?"resubmit":"status";
   const status=record?'<section id="zoom-status-card" class="req-card"><div class="req-ticket"><span class="req-note">REQUEST ID</span><strong>'+esc(record.id)+'</strong>'+badge(record.status)+'</div><h2>'+esc(record.title)+'</h2><p>'+esc(schedule(record))+'</p>'+(record.reason?'<div class="req-return-note">'+esc(record.reason)+'</div>':"")+(record.status==="Approved"?'<p class="req-note">DCC will provide the meeting link separately.</p>':"")+(record.status==="Revision Requested"?'<button type="button" class="req-button req-primary" id="zoom-edit">Edit and resubmit</button>':"")+'<div class="req-section"><h3>Request history</h3>'+history(record)+'</div></section>':"";
   root.innerHTML='<h1 class="req-public-title">Zoom Meeting Request</h1><p class="req-public-intro">Request a meeting schedule and tell DCC which support is needed.</p>'+banner+'<div class="req-tabs" role="tablist" aria-label="Zoom request views"><button type="button" role="tab" data-zoom-tab="new" aria-selected="'+(view==="new")+'">New request</button><button type="button" role="tab" data-zoom-tab="status" aria-selected="'+(view==="status")+'">Request status</button></div>'+
   (view==="new"||editing?'<section class="req-card"><form class="req-form" id="zoom-form">'+(editing?'<div class="req-return-note"><b>Revision requested:</b> '+esc(record.reason)+'</div>':"")+meetingFields(editing?record:{})+'<p class="req-note">All schedules use WIB. For staging enter synthetic information only.</p>'+challengeMarkup+'<button type="submit" class="req-button req-primary">'+(editing?"Resubmit request":"Submit request")+'</button></form></section>':status+'<section class="req-card"><form class="req-form" id="zoom-form"><label>Private status link<input name="link" type="password" required value="'+esc(code?API.privateLink(code,base):"")+'" placeholder="Paste the private link you saved"></label>'+challengeMarkup+'<button type="submit" class="req-button req-primary">'+(record?"Refresh status":"Check status")+'</button></form></section>')+'<div id="zoom-private-box">'+privateBox()+'</div>';
   root.querySelectorAll("[data-zoom-tab]").forEach(b=>b.onclick=()=>{if(pending)return;view=b.dataset.zoomTab;editing=false;if(view==="new"){if(lastSubmit&&!window.confirm("The previous submission may have succeeded. Save its private link before starting a new request. Continue?")){view="status";render();return}record=null;code=null;lastSubmit=null}render()});
   root.querySelector("#zoom-edit")?.addEventListener("click",()=>{editing=true;render()});
   wireCopy();root.querySelector("#zoom-form").onsubmit=e=>submit(e,action);updatePending();setupChallenge(action);
  }
  function wireCopy(){root.querySelector("#zoom-copy-link")?.addEventListener("click",()=>copy(root.querySelector("#zoom-private-link").value,root.querySelector("#zoom-copy-note")))}
  async function submit(e,action){
   e.preventDefault();if(pending||!challenge)return;
   const error=root.querySelector("#zoom-error"),fields=Object.fromEntries(new FormData(e.target));
   let payload;
   try{
    if(action==="status"){const c=API.parseLink(fields.link,base);if(!c)throw Error("Paste the private status link for this Zoom form.");if(record?.id!==c.id||code?.token!==c.token){record=null;root.querySelector("#zoom-status-card")?.remove()}code=c;payload=c}
    else{
     const data=preview.validate(fields);data.whatsapp=String(fields.whatsapp||"").trim().replace(/[^0-9]/g,"").replace(/^0/,"62");if(!/^[1-9][0-9]{7,14}$/.test(data.whatsapp))throw Error("Enter a valid WhatsApp number.");
     if(action==="submit"){const serialized=JSON.stringify(data);if(lastSubmit&&lastSubmit.serialized!==serialized)throw Error("The previous submission may have succeeded. Check its private status link before starting a new request.");if(!lastSubmit){code=API.credentials();lastSubmit={serialized,code}}else code=lastSubmit.code;payload={...data,...code}}
     else payload={...data,...code,version:record.version};
    }
    root.querySelector("#zoom-private-box").innerHTML=privateBox();wireCopy();pending=true;updatePending();error.textContent="";
    const result=await API.employee(action,payload,challenge);record=result;lastSubmit=null;editing=false;view="status";pending=false;render();
   }catch(err){pending=false;error.textContent=err.message;challenge="";updatePending();try{window.turnstile?.reset(widget)}catch{root.querySelector("#zoom-challenge-retry").hidden=false} }
  }
  render();
 }
 function mountAdmin(root){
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
   (r.status==="Pending Review"?'<div class="'+(free.length?"req-number-box":"req-return-note")+'"><strong>'+esc(free.length?free.length+" active account(s) available":"No active account available")+'</strong><p class="req-note">'+esc(free.map(x=>x.label).join(", ")||"Request a revision or adjust available accounts.")+' · Rechecked on approval.</p></div>':r.assignedLabel?'<div class="req-number-box"><strong>'+esc(r.assignedLabel)+'</strong><p class="req-note">'+(r.status==="Approved"?"Allocated in DCC only. No real Zoom meeting has been created.":"Historical allocation")+'</p></div>':"")+
   '<div class="req-actions">'+(r.status==="Pending Review"?'<button type="button" class="req-button req-primary" data-zoom-action="approve" '+(busy||!free.length?"disabled":"")+'>Approve</button><button type="button" class="req-button" data-zoom-action="revise" '+(busy?"disabled":"")+'>Request revision</button>':"")+(r.status!=="Cancelled"?'<button type="button" class="req-button req-danger" data-zoom-action="cancel" '+(busy?"disabled":"")+'>Cancel request</button>':"")+'</div>'+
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
   root.querySelector("#zoom-copy-message")?.addEventListener("click",()=>copy(root.querySelector("#zoom-message").value,root.querySelector("#zoom-message-note")));
   root.querySelector("#zoom-open-wa")?.addEventListener("click",()=>{if(!/^[1-9][0-9]{7,14}$/.test(r.whatsapp))return;window.open("https://wa.me/"+r.whatsapp+"?text="+encodeURIComponent(root.querySelector("#zoom-message").value),"_blank","noopener,noreferrer")});
  }
  function confirm(r,operation){
   if(busy||dialog||!r)return;const label={approve:"Approve meeting",revise:"Request revision",cancel:"Cancel meeting request"}[operation];const d=document.createElement("dialog");dialog=d;d.className="req-dialog";d.setAttribute("aria-label",label);d.innerHTML='<h2>'+label+'</h2><p class="req-note">Updates DCC scheduling only. No external meeting or message is created.</p><form class="req-form">'+(operation==="approve"?"":'<label>Reason <span class="req-required">*</span><textarea name="reason" required maxlength="400"></textarea></label>')+'<p class="req-alert" role="alert"></p><div class="req-actions"><button type="button" class="req-button" data-close>Back</button><button type="submit" class="req-button req-primary">'+label+'</button></div></form>';document.body.appendChild(d);d.querySelector("[data-close]").onclick=()=>{if(!busy)d.close()};d.addEventListener("cancel",e=>{if(busy)e.preventDefault()});d.addEventListener("close",()=>{d.remove();dialog=null},{once:true});
   d.querySelector("form").onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;const btn=d.querySelector("button[type=submit]");btn.disabled=true;try{detail=await API.action(client(),r,operation,new FormData(e.target).get("reason")||"");if(dead)return;notice="Request updated.";filter="All statuses";d.close();busy=false;await refresh()}catch(err){busy=false;if(!dead){d.querySelector(".req-alert").textContent=err.message;btn.disabled=false}}};
   d.showModal();
  }
  refresh();
 }
 function unmountAdmin(root){root._zoomLiveCleanup?.();preview.unmountAdmin(root)}
 window.DCCZoom={mountPublic,mountAdmin,unmountAdmin,mode:API.mode};
 if(API.mode()==="live"){document.querySelectorAll(".req-service-switch .req-preview-label").forEach(e=>e.remove());document.title=document.title.replace(" Preview","")}
})();
