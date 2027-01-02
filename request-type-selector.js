/* Employee request navigation. Keep release policy consistent with each request API. */
(()=>{
 "use strict";
 const picker=document.querySelector("[data-request-type-picker]");
 if(!picker)return;
 const config=window.DCC_REQUESTS_CONFIG;
 if(!config||config.releasePending===true)return;
 const defs=window.DCCServices.publicRequestDefs;
 const entries=[];
 if(["live","demo"].includes(config.mode))entries.push({id:"letter",label:"Letter Number",href:"request.html"});
 const zoomMode=["live","demo"].includes(config.zoomMode)?config.zoomMode:config.mode==="demo"&&config.zoomMode==null?"demo":"disabled";
 if(zoomMode!=="disabled")entries.push({id:"zoom",label:"Zoom Meeting"+(zoomMode==="demo"?" (Preview)":""),href:"request-zoom.html"});
 if(config.serviceMode==="live")for(const d of defs)entries.push({id:d.id,label:d.label,href:"request-services.html?type="+encodeURIComponent(d.id)});
 if(!entries.length)return;
 const page=picker.dataset.requestTypePicker;
 const requested=new URLSearchParams(window.location.search).get("type");
 const current=page==="service"?(defs.find(d=>d.id===requested)||defs[0]).id:page;
 const select=picker.querySelector("select");
 if(!entries.some(e=>e.id===current)){
  const placeholder=new Option("Choose request type","");
  placeholder.disabled=true;
  select.add(placeholder);
 }
 for(const e of entries)select.add(new Option(e.label,e.id));
 select.value=entries.some(e=>e.id===current)?current:"";
 select.addEventListener("change",()=>{
  const chosen=entries.find(e=>e.id===select.value);
  if(chosen&&chosen.id!==current)window.location.assign(chosen.href);
 });
 picker.hidden=false;
})();
