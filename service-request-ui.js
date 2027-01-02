/* Same-origin DCC UI; no browser-side persistence of requests or tracking codes. */
(()=>{
"use strict";
const api=window.DCCServiceRequestAPI,mdl=window.DCCServices,defs=[...mdl.defs.slice(0,8),mdl.byId("fs")];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const label=id=>mdl.byId(id)?.label||id;
const date=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
const input=(name,title,val="",required=false,type="text",maxLength=1000,readOnly=false)=>'<label>'+esc(title)+(required?' *':'')+'<input name="'+esc(name)+'" type="'+type+'" value="'+esc(val)+'" '+(required?'required ':'')+(readOnly?'readonly ':'')+(type==="text"?'maxlength="'+maxLength+'"':'')+'></label>';
const autoNumbered=id=>["ncr","fs"].includes(id);
const numberEmployeeKeys=["registered","title","owner"];
function formFields(id,values={},complete=false,employee=false){
 const d=defs.find(x=>x.id===id);if(!d)return "";
 const numberEmployee=employee&&autoNumbered(id);
 const shown=numberEmployee?numberEmployeeKeys.map(key=>d.fields.find(f=>f.key===key)):autoNumbered(id)&&!values.docNo?d.fields.filter(f=>f.key!=="docNo"):d.fields;
 return '<div class="formgrid">'+shown.map(f=>input("field-"+f.key,f.label,values[f.key]??(f.key==="registered"?date():""),numberEmployee|| (complete?f.required:["title","registered"].includes(f.key)),f.type==="date"?"date":"text",numberEmployee&&f.key==="owner"?100:1000,autoNumbered(id)&&!employee&&f.key==="docNo")).join("")+'</div>'+(!numberEmployee&&d.format?'<p class="notice">Numbering: '+esc(d.format)+(d.example?' · Example: '+esc(d.example):'')+'</p>':"")
}
const readFields=form=>Object.fromEntries([...new FormData(form)].filter(([k])=>k.startsWith("field-")).map(([k,v])=>[k.slice(6),String(v).trim()]));
const assignedNumber=r=>autoNumbered(r.service_type)&&r.document_number?'<div class="notice" data-'+esc(r.service_type)+'-number><b>'+(r.status==="Cancelled"?"Cancelled Document Number (do not use)":"Assigned Document Number")+'</b><p><code style="overflow-wrap:anywhere">'+esc(r.document_number)+'</code></p></div>':"";
const disabled=container=>{container.innerHTML='<section class="panel"><h2>Requests not available</h2><p>DCC service requests are not enabled yet.</p></section>'};
let loader;
function turnstile(){
 if(window.turnstile?.render)return Promise.resolve();
 if(!loader)loader=new Promise((resolve,reject)=>{const s=document.createElement("script");s.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";s.async=true;s.onload=()=>window.turnstile?.ready?window.turnstile.ready(resolve):reject(Error("Security verification failed to initialize."));s.onerror=()=>{s.remove();reject(Error("Security verification could not load."))};document.head.append(s)}).catch(e=>{loader=null;throw e});
 return loader;
}
function mountPublic(root){
 if(api.mode()!=="live"){disabled(root);return}
 let cfg;try{cfg=api.config()}catch(e){disabled(root);return}
 const params=new URLSearchParams(window.location.search),requestedType=params.get("type");
 const publicDefs=mdl.publicRequestDefs;
 const selectedType=publicDefs.find(d=>d.id===requestedType)||publicDefs[0];
 const newHref="request-services.html?type="+encodeURIComponent(selectedType.id),trackHref=newHref+"&view=track";
 const backLink='<p><a class="req-link" href="'+esc(newHref)+'">Back to request form</a></p>';
 let widget=null,captcha="",generation=0,current=null,busy=false,key=crypto.randomUUID(),token;
 function randomToken(){return [...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,"0")).join("")}
 token=randomToken();
 const err=x=>{const e=root.querySelector("[data-err]");if(e)e.textContent=x};
 function clean(){generation++;captcha="";if(widget!==null){try{window.turnstile?.remove(widget)}catch{}widget=null}}
 async function challenge(action){clean();const gen=generation;try{await turnstile();if(gen!==generation)return;const host=root.querySelector("[data-challenge]");if(!host)return;widget=window.turnstile.render(host,{sitekey:cfg.siteKey,action:"dcc_service_"+action,callback:v=>{if(gen===generation)captcha=v},"expired-callback":()=>{if(gen===generation)captcha=""},"error-callback":()=>{if(gen===generation){captcha="";err("Security verification failed; retry verification.")}}})}catch(e){err(e.message)}}
 function frame(html){root.innerHTML='<section class="panel">'+html+'<p data-err class="error-text" role="alert"></p></section>'}
 function newForm(){
  clean();current=null;frame('<h2>'+esc(selectedType.label)+'</h2><p>Provide the information you have. DCC completes all mandatory MDL fields before closing the request.</p><form data-public="submit">'+(autoNumbered(selectedType.id)?"":'<div class="formgrid">'+input("name","Requester name","",true)+input("department","Department","",true)+'</div>')+'<input type="hidden" name="serviceType" value="'+esc(selectedType.id)+'"><div data-fields>'+formFields(selectedType.id,{},false,true)+'</div><div class="notice"><b>Tracking code</b><p>Keep this private code before submitting; it is needed to check the status or revise the request.</p><code style="overflow-wrap:anywhere">'+esc(token)+'</code></div><div data-challenge></div><button class="primary" type="submit">Submit request</button></form>');challenge("submit")
 }
 function lookupForm(id="",secret=""){clean();current=null;frame('<h2>Track or revise request</h2><form data-public="status">'+input("id","Request reference",id,true)+input("token","Private tracking code",secret,true)+'<div data-challenge></div><button class="primary" type="submit">Check status</button></form>'+backLink);challenge("status")}
 function recordView(r,secret){
  clean();current={r,secret};frame('<h2>'+esc(label(r.service_type))+'</h2><p><b>Reference:</b> '+esc(r.id)+'</p><p><b>Status:</b> '+esc(r.status)+'</p>'+assignedNumber(r)+(r.note?'<div class="notice">'+esc(r.note)+'</div>':"")+(r.status==="Revision Requested"?'<form data-public="revise">'+formFields(r.service_type,r.fields,false,true)+'<div data-challenge></div><button class="primary" type="submit">Resubmit revised request</button></form>':'<div class="legendlist">'+defs.find(d=>d.id===r.service_type).fields.filter(f=>!autoNumbered(r.service_type)||f.key!=="docNo").map(f=>'<div><span>'+esc(f.label)+'</span><b>'+esc(r.fields?.[f.key]||"—")+'</b></div>').join("")+'</div><button data-tab="status" type="button">Check again</button>')+backLink);
  if(r.status==="Revision Requested")challenge("revise")
 }
 root.addEventListener("click",e=>{const b=e.target.closest('[data-tab="status"]');if(!b)return;if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();if(busy)return;try{history.replaceState(null,"",trackHref)}catch{}lookupForm(current?.r.id||"",current?.secret||"")});
 root.addEventListener("submit",async e=>{
  const f=e.target,action=f.dataset.public;if(!action)return;e.preventDefault();if(busy)return;err("");if(!captcha){err("Complete security verification first.");return}
  const values=Object.fromEntries(new FormData(f));let payload,secret;
  if(action==="submit"){payload={serviceType:selectedType.id,fields:readFields(f),...(autoNumbered(selectedType.id)?{}:{name:values.name,department:values.department})};secret=token}
  else if(action==="status"){payload={id:values.id.trim()};secret=values.token.trim()}
  else {payload={id:current.r.id,version:current.r.version,fields:readFields(f)};secret=current.secret}
  busy=true;const button=f.querySelector('[type="submit"]');button.disabled=true;
  try{const response=await api.employee(action,payload,secret,captcha,key);
   if(action==="submit"){clean();current={r:{id:response.id},secret};frame('<h2>Request submitted</h2><p>Status: Pending Approval</p><p><b>Request reference:</b> <code>'+esc(response.id)+'</code></p><p><b>Private tracking code:</b> <code style="overflow-wrap:anywhere">'+esc(secret)+'</code></p><p>Save both values and the tracking link. They will not be saved on this device.</p><p><a class="req-link" href="'+esc(trackHref)+'" data-tab="status">Track request</a></p>'+backLink);key=crypto.randomUUID();token=randomToken()}
   else recordView(response.request,secret);
  }catch(e){err(e.message||"Request failed.");challenge(action)}finally{busy=false;button.disabled=false}
 });
 if(params.get("view")==="track")lookupForm();else newForm();
}
function mountAdmin(root){
 if(root._serviceMount)return;
 if(api.mode()!=="live"){disabled(root);return}
 const client=()=>window.DCCCloud?.getRequestClient?.();let records=[],selected=null,filter="",alive=true,busy=false;
 const err=x=>{const e=root.querySelector("[data-err]");if(e)e.textContent=x};
 function render(){
  const r=records.find(x=>x.id===selected),rows=records.filter(x=>!filter||x.status===filter);
  root.innerHTML='<div class="panel"><div class="between"><h2>DCC service requests</h2><button type="button" data-cmd="refresh">Refresh</button></div><label>Status<select data-filter><option value="">All statuses</option>'+["Pending Approval","In Progress","Revision Requested","Completed","Cancelled"].map(x=>'<option '+(filter===x?'selected':'')+'>'+x+'</option>').join("")+'</select></label><p>'+rows.length+' requests</p><div class="tablewrap"><table><thead><tr><th>Service</th><th>Requester</th><th>Subject</th><th>Status</th><th>Action</th></tr></thead><tbody>'+rows.map(x=>'<tr><td>'+esc(label(x.service_type))+'</td><td>'+esc(x.requester_name)+' · '+esc(x.department)+'</td><td>'+esc(x.fields?.title)+'</td><td>'+esc(x.status)+'</td><td><button type="button" data-select="'+esc(x.id)+'">Review</button></td></tr>').join("")+'</tbody></table></div></div>'+(r?detail(r):"")+'<p role="alert" data-err class="error-text"></p>';
 }
 function detail(r){
  const ncr=r.service_type==="ncr",numbered=autoNumbered(r.service_type),needsNumber=numbered&&!r.document_number&&["Pending Approval","In Progress"].includes(r.status),complete=r.status==="In Progress"&&!needsNumber,open=["Pending Approval","In Progress","Revision Requested"].includes(r.status);
  return '<section class="panel" style="margin-top:16px"><h2>'+esc(label(r.service_type))+' · '+esc(r.status)+'</h2><p>'+esc(r.requester_name)+(r.department?' / '+esc(r.department):'')+' · '+esc(r.id)+'</p>'+(r.note?'<p class="notice">'+esc(r.note)+'</p>':"")+(r.mdl_record_id?'<p class="notice">MDL registered: '+esc(r.mdl_record_id)+'</p>':"")+assignedNumber(r)+'<form data-admin>'+(needsNumber&&ncr?'<div class="notice"><b>Automatic NCR numbering</b><p>Enter the department and vendor codes. The system assigns the next annual sequence using the document date.</p></div><div class="formgrid">'+input("departmentCode","Department code",r.department||"",true,"text",20)+input("vendorCode","Vendor code","",true,"text",20)+'</div>':needsNumber?'<div class="notice"><b>Automatic FS numbering</b><p>The next annual number is assigned using the document date.</p></div>':"")+formFields(r.service_type,numbered?{...r.fields,docNo:r.document_number||""}:r.fields,complete)+(open?'<label>Note / reason<textarea name="note" maxlength="1000"></textarea></label><div class="toolbar">'+(r.status==="Pending Approval"?'<button type="button" data-cmd="accept" class="primary">'+(needsNumber?"Accept & assign number":"Accept")+'</button>':"")+(needsNumber&&r.status==="In Progress"?'<button type="button" class="primary" data-cmd="allocate_'+esc(r.service_type)+'">Assign document number</button>':"")+(complete?'<button type="submit" class="primary">Complete & register MDL</button>':"")+(["Pending Approval","In Progress"].includes(r.status)?'<button type="button" data-cmd="revise">Request revision</button>':"")+'<button type="button" data-cmd="cancel">Cancel request</button></div>':"")+'</form><h3>History</h3><div class="audit-events">'+(r.history||[]).map(h=>'<div class="audit-event"><b>'+esc(h.event)+'</b><p>'+esc(h.actor||"Employee")+' · '+esc(h.at)+'</p>'+esc(h.note)+'</div>').join("")+'</div></section>';
 }
 async function refresh(){if(busy||!alive)return;busy=true;try{const data=await api.queue(client());if(alive){records=data;render()}}catch(e){if(alive)err(e.message)}finally{busy=false}}
 async function act(cmd){
  if(busy||!alive)return;const r=records.find(x=>x.id===selected),form=root.querySelector("[data-admin]");if(!r||!form)return;
  const values=new FormData(form),note=String(values.get("note")||"").trim();
  let fields=cmd==="complete"?readFields(form):null;
  if((cmd==="accept"||cmd==="allocate_ncr")&&r.service_type==="ncr"&&!r.document_number){
   const departmentCode=(values.get("departmentCode")||"").trim().toUpperCase(),vendorCode=(values.get("vendorCode")||"").trim().toUpperCase();
   if(!/^[A-Z0-9]{1,20}$/.test(departmentCode)||!/^[A-Z0-9]{1,20}$/.test(vendorCode)){err("Enter the Department and Vendor codes (letters/numbers only).");return}
   fields={departmentCode,vendorCode};
  }
  if(["revise","cancel"].includes(cmd)&&!note){err("Enter a reason first.");return}
  if(cmd==="complete"){const invalid=mdl.validate(r.service_type,fields);if(invalid){err(invalid);return}}
  busy=true;try{const result=await api.action(client(),r.id,r.version,cmd,note,fields);if(!alive)return;busy=false;await refresh();if(result.mdl_record_id)await window.DCCCloud?.refresh?.()}catch(e){if(alive)err(e.message)}finally{busy=false}
 }
 const click=e=>{const b=e.target.closest("button");if(!b||busy)return;if(b.dataset.select){selected=b.dataset.select;render()}else if(b.dataset.cmd==="refresh")refresh();else if(b.dataset.cmd)act(b.dataset.cmd)};
 const change=e=>{if(e.target.hasAttribute("data-filter")){filter=e.target.value;render()}};
 const submit=e=>{if(e.target.hasAttribute("data-admin")){e.preventDefault();act("complete")}};
 root.addEventListener("click",click);root.addEventListener("change",change);root.addEventListener("submit",submit);
 root._serviceMount={cleanup(){alive=false;root.removeEventListener("click",click);root.removeEventListener("change",change);root.removeEventListener("submit",submit);root._serviceMount=null}};
 render();refresh()
}
window.DCCServiceRequests={mountPublic,mountAdmin,mode:api.mode};
})();
