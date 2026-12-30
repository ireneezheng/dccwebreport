/* Live Zoom request adapter. This module never stores credentials or requests. */
(function(factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else window.DCCZoomAPI=api})(function(){"use strict";
 const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,TOKEN=/^[0-9a-f]{64}$/i;
 const mode=()=>{const r=globalThis.DCC_REQUESTS_CONFIG;if(!r||r.releasePending===true)return "disabled";return ["live","demo"].includes(r.zoomMode)?r.zoomMode:r.mode==="demo"&&r.zoomMode==null?"demo":"disabled"};
 function config(){
  if(mode()!=="live")throw Error("Live Zoom requests are disabled.");
  const r=globalThis.DCC_REQUESTS_CONFIG,b=globalThis.DCC_CONFIG,url=String(b?.url||"").replace(/\/$/,"");
  if(r.mode!=="live"||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)||url!==String(r.approvedProjectUrl||"").replace(/\/$/,"")||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(b?.publishableKey||"")||!r.turnstileSiteKey)throw Error("Zoom configuration does not match the approved Supabase project.");
  return {url,key:b.publishableKey,siteKey:r.turnstileSiteKey};
 }
 function credentials(){return {id:crypto.randomUUID(),token:[...crypto.getRandomValues(new Uint8Array(32))].map(b=>b.toString(16).padStart(2,"0")).join("")}}
 function privateLink(c,base){if(!validCode(c))throw Error("Invalid private link");const u=new URL(base);u.search="";u.hash=new URLSearchParams({id:c.id,token:c.token}).toString();return u.href}
 function validCode(c){return !!c&&UUID.test(c.id||"")&&TOKEN.test(c.token||"")}
 function parseLink(value,base){try{const expected=new URL(base),u=new URL(value,base);if(u.origin!==expected.origin||u.pathname!==expected.pathname||u.username||u.password)return null;const h=new URLSearchParams(u.hash.slice(1)),c={id:h.get("id")?.toLowerCase(),token:h.get("token")?.toLowerCase()};return validCode(c)?c:null}catch{return null}}
 function mapRecord(r){if(!r?.id||!r.payload||!Number.isInteger(r.version))throw Error("Invalid Zoom response.");const {whatsapp,...payload}=r.payload;return {...payload,id:r.id,status:r.status,version:r.version,accountId:r.account_id,assignedLabel:r.assigned_label,createdAt:r.created_at,updatedAt:r.updated_at,reason:r.reason||"",manualMeeting:r.manual_meeting?{joinUrl:r.manual_meeting.join_url,meetingId:r.manual_meeting.meeting_id,passcode:r.manual_meeting.passcode||"",updatedAt:r.manual_meeting.updated_at}:null,history:(r.history||[]).map(h=>({title:h.event,actor:h.actor_name,at:h.occurred_at,detail:h.detail||""}))}}
 async function employee(action,payload,challenge){
  const c=config();
  if(!["submit","status","resubmit"].includes(action)||!validCode(payload)||!challenge)throw Error("A valid request link and security verification are required.");
  let res;try{res=await fetch(c.url+"/functions/v1/dcc-zoom-request",{method:"POST",headers:{"Content-Type":"application/json",apikey:c.key},body:JSON.stringify({action,payload,challenge}),cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(20000)})}catch{throw Error("Unable to reach DCC. Keep your private link and retry.")}
  const body=await res.json().catch(()=>null);if(!res.ok||!body?.ok)throw Error(body?.error||"DCC could not process this request.");
  if(body.record?.id!==payload.id)throw Error("DCC returned an unexpected request reference.");
  return mapRecord(body.record);
 }
 async function rpc(client,name,params={}){
  config();if(!client)throw Error("Sign in to the workspace first.");
  const {data,error}=await client.rpc(name,params);if(error)throw Error(error.message||"DCC database request failed.");return data;
 }
 async function queue(client){const rows=[],limit=500;for(let offset=0;offset<=10000;offset+=limit){const page=await rpc(client,"dcc_zoom_admin_queue",{p_offset:offset,p_limit:limit});if(!Array.isArray(page))throw Error("Invalid queue response.");rows.push(...page.map(mapRecord));if(page.length<limit)return rows}throw Error("The queue exceeds its display limit. Ask DCC to archive older records.")}
 async function detail(client,id){return mapRecord(await rpc(client,"dcc_zoom_admin_detail",{p_id:id}))}
 async function action(client,r,operation,reason=""){return mapRecord(await rpc(client,"dcc_zoom_admin_action",{p_id:r.id,p_version:r.version,p_action:operation,p_reason:reason}))}
 async function reviseSchedule(client,r,schedule,reason){return mapRecord(await rpc(client,"dcc_zoom_admin_revise_schedule",{p_id:r.id,p_version:r.version,p_date:schedule.date,p_start:schedule.start,p_end:schedule.end,p_reason:reason}))}
 function parseInvitation(value){
  const raw=String(value||"").trim();if(!raw||raw.length>12000)throw Error("Paste the Zoom invitation or attendee join link.");
  const matches=raw.match(/https:\/\/[^\s<>"']+/gi)||[];
  const candidates=matches.map(x=>x.replace(/[),.;]+$/,"")).filter(x=>/^https:\/\/([a-zA-Z0-9-]+\.)*zoom\.us\/j\/[0-9]{9,11}(\?[a-zA-Z0-9._~%=&+-]+)?$/.test(x)&&!/[?&](zak|start_url|token|access_token)=/i.test(x));
  if(!candidates.length)throw Error("No valid Zoom attendee join link found. Copy the invitation, not the host start link.");
  const links=[...new Set(candidates)];if(links.length!==1)throw Error("More than one Zoom join link found. Paste only the invitation for this meeting.");
  const joinUrl=links[0],meetingId=joinUrl.match(/\/j\/([0-9]{9,11})/)[1];
  const line=raw.match(/^\s*Meeting ID\s*:\s*([0-9 -]+)\s*$/im);
  if(line&&line[1].replace(/[^0-9]/g,"")!==meetingId)throw Error("Meeting ID does not match the join link.");
  const passcode=(raw.match(/^\s*(?:Passcode|Password)\s*:[ \t]*([^\r\n]*)/im)?.[1]||"").trim();
  if(passcode.length>100||/[\x00-\x1f\x7f]/.test(passcode))throw Error("Check the meeting passcode.");
  return {joinUrl,meetingId,passcode};
 }
 async function saveInvitation(client,r,invitation){return mapRecord(await rpc(client,"dcc_zoom_save_manual_meeting",{p_id:r.id,p_version:r.version,p_join_url:invitation.joinUrl,p_meeting_id:invitation.meetingId,p_passcode:invitation.passcode}))}
 async function accounts(client){const list=await rpc(client,"dcc_zoom_accounts_list");if(!Array.isArray(list))throw Error("Invalid account list.");return list}
 async function saveAccount(client,id,label,active){return rpc(client,"dcc_zoom_account_save",{p_id:id||null,p_label:label,p_active:active})}
 function freeAccounts(accounts,rows,r){return accounts.filter(a=>a.active&&!rows.some(m=>m.id!==r.id&&m.status==="Approved"&&m.accountId===a.id&&m.date===r.date&&m.start<r.end&&r.start<m.end))}
 return {mode,config,credentials,privateLink,parseLink,validCode,mapRecord,employee,queue,detail,action,reviseSchedule,parseInvitation,saveInvitation,accounts,saveAccount,freeAccounts};
});
