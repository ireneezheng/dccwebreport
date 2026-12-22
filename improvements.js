/* Improvement Report page for DCC Workspace (account branch only)
 * Same template sections as the supplied Improvement Report reference.
 * Word is generated from the latest SAVED record, never unsaved form input.
 */
(()=>{"use strict";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const cloud=window.DCCCloud;
const fmt=v=>v?String(v).slice(0,10).split("-").reverse().join("-"):"—";
const iso=v=>{if(!v)return"";const m=String(v).trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);if(!m)return null;const result=m[3]+"-"+m[2]+"-"+m[1];const date=new Date(result+"T00:00:00Z");return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===result?result:null};
const localToday=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
const categories=["Quality","Efficiency","QHSE","Service(Security/CSR)"];
let records=[],editing=null,saving=false;
const button=(action,title,style="")=>'<button type="button" class="'+style+'" data-imp-action="'+esc(action)+'">'+esc(title)+'</button>';
function render(reports){
 records=Array.isArray(reports)?reports:[];
 const sorted=[...records].sort((a,b)=>(b.date||"").localeCompare(a.date||""));
 return '<section class="panel"><div class="between"><div><h2>Improvement Reports</h2><p>Create improvement records using the standard Project Summary, Benefit and Risk, and Before/After Condition layout. Export the most recently saved version to Word.</p></div><span class="small">'+sorted.length+' reports</span></div>'+
 '<div class="toolbar">'+button("new","+ New Improvement Report","primary")+button("template","Blank Word Template")+'</div>'+
 '<div class="tablewrap"><table><thead><tr><th>Date</th><th>Subject</th><th>Team</th><th>Category</th><th>Created by</th><th>Last edited by</th><th>Updated</th><th>Actions</th></tr></thead><tbody>'+
 (sorted.length?sorted.map(r=>{
  const m=r._meta||{};
  return '<tr><td>'+fmt(r.date)+'</td><td class="title">'+esc(r.title||r.subject||"Untitled")+'</td><td>'+esc(r.team||"—")+'</td><td>'+esc(r.category||"—")+'</td><td>'+esc(m.creator_name||"—")+'</td><td>'+esc(m.editor_name||"—")+'</td><td>'+esc(m.updated_at?new Date(m.updated_at).toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}):"—")+'</td><td>'+
 button("edit:"+r.id,"Edit")+button("word:"+r.id,"Export Word")+button("history:"+r.id,"History")+'</td></tr>';
 }).join(""):'<tr><td colspan="8">No improvement reports yet. Select New Improvement Report.</td></tr>')+'</tbody></table></div></section>';
}
const txt=(label,key,value="",required=false)=>'<label>'+esc(label)+'<input name="'+key+'" value="'+esc(value)+'" '+(required?"required":"")+'></label>';
const area=(label,key,value="",placeholder="")=>'<label class="full">'+esc(label)+'<textarea name="'+key+'" rows="4" placeholder="'+esc(placeholder)+'">'+esc(value)+'</textarea></label>';
function open(id){
 if(!cloud.isReady())return;
 const r=records.find(x=>x.id===id)||{};
 editing={id:id||null,version:r._meta?.version??null};
 cloud.setEditing(id||null);
 const list=categories.map(cat=>'<option value="'+esc(cat)+'" '+(r.category===cat?"selected":"")+'>'+esc(cat)+'</option>').join("");
 const html='<div class="between"><h2 id="modal-title">'+(id?"Edit Improvement Report":"New Improvement Report")+'</h2>'+button("close","✕")+'</div>'+
 (id?'<p class="small">Created by <b>'+esc(r._meta?.creator_name||"—")+'</b> · Last edited by <b>'+esc(r._meta?.editor_name||"—")+'</b> · Version '+esc(r._meta?.version||"1")+'</p>':"")+
 '<form id="improvement-form"><div class="formgrid">'+
 txt("Subject (Improvement Title)","title",r.title||r.subject||"",true)+
 txt("Date (DD-MM-YYYY)","date",r.date?fmt(r.date):fmt(localToday()),true)+
 txt("Team (Related Department)","team",r.team||"",true)+
 '<label>Category<select name="category">'+list+'</select></label>'+
 '<div class="full"><h3>I. PROJECT SUMMARY</h3></div>'+
 area("Description","projectSummary",r.projectSummary||"","Describe the project and reason for the improvement.")+
 '<div class="full"><h3>II. BENEFIT AND RISK ANALYSIS</h3></div>'+
 area("Description","benefitRisk",r.benefitRisk||"","Describe benefits and risks.")+
 '<div class="full"><h3>III. IMPROVEMENT ACTION</h3></div>'+
 '<div class="full"><b>a. BEFORE CONDITION:</b></div>'+
 area("Description","beforeCondition",r.beforeCondition||"")+
 area("Documentation / evidence reference (optional)","beforeDocumentation",r.beforeDocumentation||"","Enter photo identifiers, locations, links, or document references.")+
 '<div class="full"><b>b. AFTER CONDITION:</b></div>'+
 area("Description","afterCondition",r.afterCondition||"")+
 area("Documentation / evidence reference (optional)","afterDocumentation",r.afterDocumentation||"","Enter photo identifiers, locations, links, or document references.")+
 '</div><p class="small">The Word document uses the latest saved content. Evidence references are exported as text; actual photo uploads are not supported yet.</p>'+
 '<div class="actions">'+(id?button("delete:"+id,"Delete","danger"):"<span></span>")+
 '<div class="row">'+(id?button("word:"+id,"Export saved Word"):"")+'<button class="primary" type="submit" id="improvement-save">Save Report</button></div></div>'+
 '<p id="improvement-error" class="error-text" role="alert"></p></form>';
 document.querySelector("#dialog-inner").innerHTML=html;
 document.querySelector("#dialog").showModal();
}
function close(){editing=null;saving=false;cloud.setEditing(null);document.querySelector("#dialog").close()}
async function save(event){
 event.preventDefault();if(!editing||saving)return;
 const form=event.target,inputs=Object.fromEntries(new FormData(form).entries());
 const date=iso(inputs.date);const err=document.querySelector("#improvement-error");
 if(!date){err.textContent="Invalid date. Use DD-MM-YYYY.";return}
 inputs.date=date;
 const current=records.find(x=>x.id===editing.id)||{};
 const version=editing.version;
 const record={...current,...inputs};
 if(!editing.id)delete record.id;
 saving=true;const saveButton=document.querySelector("#improvement-save");saveButton.disabled=true;saveButton.textContent="Saving…";
 try{
  await cloud.save("imp",record,version);
  close();
  alert("Improvement Report saved. Export Word to download its latest version.");
 }catch(error){
  err.textContent=(error?.message||String(error))+" Your entered text remains in this form.";
 }finally{
  saving=false;const b=document.querySelector("#improvement-save");if(b){b.disabled=false;b.textContent="Save Report"}
 }
}
async function exportWord(id){
 try{
  if(!cloud.isReady())throw Error("Please sign in first.");
  await cloud.refresh();
  const r=cloud.getRows().get(id);
  if(!r||r.kind!=="imp")throw Error("This saved report was not found or has been deleted.");
  if(!window.DCCWord)throw Error("Word exporter has not loaded. Please refresh the page.");
  await window.DCCWord.exportReport({...r.payload,id:r.id,_meta:{version:r.version}});
 }catch(e){alert("Word export failed: "+(e?.message||e))}
}
async function history(id){
 try{
  const events=await cloud.history(id);
  const html='<div class="between"><h2 id="modal-title">Improvement Report History</h2>'+button("close","✕")+'</div><p>Server-recorded changes and authors.</p>'+
    (events.length?events.map(a=>'<div class="audit-event"><b>'+esc(a.action)+'</b> · '+esc(a.actor_name||"—")+'<div class="small">'+esc(new Date(a.occurred_at).toLocaleString("en-GB"))+'</div></div>').join(""):"<p>No history yet.</p>");
  document.querySelector("#dialog-inner").innerHTML=html;document.querySelector("#dialog").showModal();
 }catch(e){alert("Could not retrieve history: "+(e?.message||e))}
}
async function remove(id){
 const r=records.find(x=>x.id===id);
 if(!r||!confirm("Delete this shared Improvement Report? This affects both accounts."))return;
 try{await cloud.remove("imp",id,editing?.id===id?editing.version:r._meta.version);close()}
 catch(e){alert("Delete failed: "+(e?.message||e))}
}
document.addEventListener("click",async event=>{
 const target=event.target.closest("[data-imp-action]");if(!target)return;
 const value=target.dataset.impAction||"";
 if(value==="new"){open();return}
 if(value==="close"){close();return}
 if(value==="template"){try{
  const temp={id:"template",title:"(Improvement Title)",date:"",team:"(Related Dept.)",category:"Quality/Efficiency/QHSE/Service(Security/CSR)"};
  await window.DCCWord.exportReport(temp);
 }catch(e){alert(e.message||e)}return}
 if(value.startsWith("edit:")){open(value.slice(5));return}
 if(value.startsWith("word:")){await exportWord(value.slice(5));return}
 if(value.startsWith("history:")){await history(value.slice(8));return}
 if(value.startsWith("delete:")){await remove(value.slice(7));return}
});
document.addEventListener("submit",event=>{if(event.target.id==="improvement-form")save(event)});
window.DCCImprovement={render,open,exportWord};
})();