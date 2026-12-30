/* Request integration: demo mode never contacts Supabase. Live mode is explicit,
   uses the existing DCC session for admin RPCs, and calls only the guarded public
   Edge Function for employee actions. No service role key is used here. */
(function(factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  else window.DCCRequestAPI=api;
})(function(){"use strict";
  const mode=()=>{const r=globalThis.DCC_REQUESTS_CONFIG;if(!r||r.releasePending===true)return "disabled";return ["live","demo"].includes(r.mode)?r.mode:"disabled"};
  const config=()=>{
    if(mode()!=="live")throw Error("Live requests are disabled.");
    const requests=globalThis.DCC_REQUESTS_CONFIG,base=globalThis.DCC_CONFIG;
    const url=String(base?.url||"").replace(/\/$/,"");
    if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)
       ||url!==String(requests.approvedProjectUrl||"").replace(/\/$/,"")
       ||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(base?.publishableKey||"")
       ||!requests.turnstileSiteKey)throw Error("Live request configuration is incomplete or does not match the approved Supabase project.");
    return {url,key:base.publishableKey,siteKey:requests.turnstileSiteKey};
  };
  async function employee(action,payload,captcha,key){
    const c=config();
    if(!captcha)throw Error("Complete the security verification first.");
    let response;
    try{
      response=await fetch(c.url+"/functions/v1/dcc-letter-request",{
        method:"POST",headers:{"Content-Type":"application/json",apikey:c.key},
        body:JSON.stringify({action,payload,challenge:captcha,requestKey:key||undefined}),
        cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(20000)
      });
    }catch{throw Error("Could not reach DCC. Please verify again and retry.");}
    let body;try{body=await response.json()}catch{throw Error("DCC request service returned an invalid response.");}
    if(!response.ok||!body.ok)throw Error(body.error||"DCC could not process the request. Please try again.");
    if(!body.id)throw Error("DCC did not return a request reference.");
    return {id:body.id,status:action==="submit"?"Pending Approval":"Return Requested"};
  }
  async function rpc(client,name,params={}){
    config();
    if(!client)throw Error("Sign in to the DCC workspace first.");
    const {data,error}=await client.rpc(name,params);
    if(error)throw Error(error.message||"DCC database request failed.");
    return data;
  }
  const mapRecord=r=>({
    id:r.id,name:r.requester_name,department:r.department,type:r.letter_type,subject:r.subject,
    date:r.letter_date,whatsapp:r.whatsapp,status:r.status,created:r.created_at,
    number:r.letter_number||"",letterCode:r.letter_code||"",allocatedAt:r.allocated_at||"",returnToken:r.return_token||"",returnReason:r.return_reason,
    unusedConfirmed:r.return_unused_confirmed,rejectReason:r.rejection_reason,reusedBy:r.reused_by,
    isAvailable:r.is_available===true,mdlReady:Object.prototype.hasOwnProperty.call(r,'mdl_record_id'),mdlRecordId:r.mdl_record_id||'',
    history:(r.history||[]).map(h=>({title:h.event_type,at:h.occurred_at,detail:[
      h.actor_name,h.details?.letter_number,h.details?.reassigned_letter_number?"Reassigned as "+h.details.reassigned_letter_number:null,h.details?.reason,h.details?.new_request_id?h.details.new_request_id:null,
      h.details?.reused_from_request_id?h.details.reused_from_request_id:null
    ].filter(Boolean).join(" · ")}))
  });
  async function queue(client){
    const rows=[],limit=500;
    for(let offset=0;offset<=10000;offset+=limit){
      const page=await rpc(client,"dcc_letter_admin_queue",{p_offset:offset,p_limit:limit});
      if(!Array.isArray(page))throw Error("DCC returned an invalid request queue.");
      rows.push(...page.map(mapRecord));
      if(page.length<limit)return rows;
    }
    throw Error("The request queue exceeds its current display limit. Ask DCC to archive or add server-side filtering.");
  }
  async function detail(client,id){const record=await rpc(client,"dcc_letter_admin_detail",{p_request_id:id});if(!record?.id)throw Error("Request not found.");return mapRecord(record);}
  async function adminAction(client,action,id,params={}){
    const names={reserve:"dcc_letter_reserve",issue:"dcc_letter_issue",reject:"dcc_letter_reject",release:"dcc_letter_release",decline:"dcc_letter_decline_return",syncMdl:"dcc_letter_sync_issued"};
    if(!names[action])throw Error("Unknown request action.");
    const data=await rpc(client,names[action],{p_request_id:id,...params});
    return data;
  }
  return {mode,config,employee,queue,detail,adminAction,mapRecord};
});
