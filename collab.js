/* DCC collaborative backend — Supabase Auth + Postgres Realtime.
 * No service-role secrets belong in client-side source code.
 */
(()=>{"use strict";
const conf=window.DCC_CONFIG||{};
const configured=Boolean(
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(conf.url||"") &&
  typeof conf.publishableKey==="string" && conf.publishableKey.length>20
);
let client=null, channel=null, members=[], rows=new Map(), user=null, ready=false, online=[], watch=null, notice=null, presenceCallback=null, authSubscription=null, refreshTimer=null, connectionSerial=0, editedId=null;
const getName=id=>{const m=members.find(m=>m.user_id===id);return m?.username||m?.display_name||(id?String(id).slice(0,8):"Unknown")};
function emit(){
 if(!ready)return;
 const out={documents:[],activities:[]};
 for(const r of rows.values()){
   const record={...r.payload,id:r.id,_meta:{version:r.version,created_by:r.created_by,updated_by:r.updated_by,created_at:r.created_at,updated_at:r.updated_at,creator_name:getName(r.created_by),editor_name:getName(r.updated_by)}};
   out[r.kind==="doc"?"documents":"activities"].push(record);
 }
 watch?.(out);
}
function status(state,detail=""){notice?.({state,detail,user,displayName:user?getName(user.id):"",online});}
function clearLive(){
 if(refreshTimer){clearTimeout(refreshTimer);refreshTimer=null;}
 if(channel&&client)client.removeChannel(channel).catch(()=>{});
 channel=null;rows.clear();members=[];ready=false;online=[];user=null;editedId=null;
 presenceCallback?.([]);
}
async function load(){
 if(!ready||!user)return false;
 const generation=connectionSerial,actor=user.id;
 const fetched=[];let cursor=null;
 // PostgREST's default response limit must not hide older imported MDL rows.
 while(true){
   let query=client.from("dcc_records").select("id,kind,payload,version,created_by,updated_by,created_at,updated_at").order("id",{ascending:true}).limit(500);
   if(cursor!==null)query=query.gt("id",cursor);
   const {data,error}=await query;
   if(generation!==connectionSerial||!ready||user?.id!==actor)return false;
   if(error){status("error",error.message);return false;}
   fetched.push(...data);
   if(data.length<500)break;
   const next=data.at(-1).id;if(cursor===next){status("error","Unable to paginate workspace records.");return false;}cursor=next;
 }
 rows=new Map(fetched.map(r=>[r.id,r]));
 emit();status("ready");return true;
}
// Re-fetch authoritative rows after each database change, rather than trusting client-supplied content.
function scheduleLoad(){
 if(refreshTimer)clearTimeout(refreshTimer);
 refreshTimer=setTimeout(()=>{refreshTimer=null;load()},180);
}
async function observe(){
 // Private channel: only approved members can read/publish Presence.
 // Configure realtime.messages policies in supabase/schema.sql before enabling.
 await client.realtime.setAuth();
 channel=client.channel("dcc-team-presence", {config:{private:true,presence:{key:user.id}}});
 channel.on("presence",{event:"sync"},()=>{
   const state=channel.presenceState();
   online=Object.values(state).flat().map(p=>({user_id:p.user_id,name:getName(p.user_id),editing:p.editing||null})).filter((p,i,a)=>a.findIndex(x=>x.user_id===p.user_id)===i);
   presenceCallback?.(online);status("ready");
 }).on("postgres_changes",{event:"*",schema:"public",table:"dcc_records"},scheduleLoad)
 .subscribe(async state=>{
   if(state==="SUBSCRIBED"){
     await channel.track({user_id:user.id,editing:editedId,at:new Date().toISOString()});
   }else if(state==="CHANNEL_ERROR"||state==="TIMED_OUT")status("reconnecting","Realtime connection interrupted. Reconnecting automatically.");
 });
}
async function connect(){
 const token=++connectionSerial;let result;
 try{
   const auth=await client.auth.getUser();
   if(token!==connectionSerial)return;
   if(auth.error||!auth.data.user){clearLive();status("signed_out");return;}
   const person=auth.data.user;
   result=await client.from("dcc_members").select("user_id,display_name,username").order("added_at");
   if(token!==connectionSerial)return;
   if(result.error)throw result.error;
   if(!result.data.some(m=>m.user_id===person.id)){
     clearLive();status("denied","This account is not on the DCC approved-member list. Ask the project owner to add its Auth user UUID.");
     return;
   }
   if(channel)client.removeChannel(channel).catch(()=>{});
   user=person;members=result.data;
   const profile=members.find(m=>m.user_id===person.id);
   // Google users do not need to create a DCC password or username.
   // Invited email/password users still complete their username/password setup.
   const linkedGoogle=person.identities?.some(i=>i.provider==="google")||
     person.app_metadata?.providers?.includes("google")||person.app_metadata?.provider==="google";
   if(!profile?.username&&!linkedGoogle){
     ready=false;status("onboarding");return;
   }
   ready=true;status("loading");
   if(!await load()||token!==connectionSerial)return;
   await observe();
 }catch(err){if(token!==connectionSerial)return;ready=false;status("error",err.message||String(err));}
}
async function start(handlers){
 watch=handlers.onData;notice=handlers.onStatus;presenceCallback=handlers.onPresence;
 if(!configured){status("setup");return;}
 if(!window.supabase?.createClient){
   try {
     if(window.DCC_SUPABASE_READY)await window.DCC_SUPABASE_READY;
   }catch(err){
     status("error",err.message||"Supabase SDK could not load.");
     return;
   }
 }
 if(!window.supabase?.createClient){
   status("error","Supabase SDK is missing. Reload the website outside the Netlify embedded preview.");
   return;
 }
 client=window.supabase.createClient(conf.url.replace(/\/$/,""),conf.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 status("loading");
 const {data:auth}=client.auth.onAuthStateChange((event)=>{
   if(event==="SIGNED_OUT"){connectionSerial++;clearLive();status("signed_out");}
   else if(event==="SIGNED_IN"||event==="USER_UPDATED")setTimeout(connect,0);
 });
 authSubscription=auth.subscription;
 await connect();
}
async function signIn(username,password){
 if(!client || !configured)throw Error("Cloud authentication has not been configured.");
 const loginUrl=conf.url.replace(/\/$/,"")+"/functions/v1/dcc-username-login";
 const response=await fetch(loginUrl,{
   method:"POST",
   headers:{"Content-Type":"application/json","apikey":conf.publishableKey},
   body:JSON.stringify({username:String(username||"").trim().toLowerCase(),password})
 });
 let payload={};
 try{payload=await response.json()}catch{throw Error("The login service returned an invalid response.");}
 if(!response.ok)throw Error(payload.error||"Username or password is incorrect.");
 if(!payload.access_token||!payload.refresh_token)throw Error("The login service returned an incomplete session.");
 const {error}=await client.auth.setSession({
   access_token:payload.access_token,refresh_token:payload.refresh_token
 });
 if(error)throw error;
 await connect();
}
async function finishSetup(username,password){
 if(!client)throw Error("Supabase is not connected.");
 const chosen=String(username||"").trim().toLowerCase();
 if(!/^[a-z][a-z0-9_.-]{2,23}$/.test(chosen))
   throw Error("Username: 3–24 characters; begin with a letter and use letters, numbers, dots, underscores or dashes.");
 if(typeof password!=="string"||password.length<12||password.length>128)
   throw Error("Password must be between 12 and 128 characters.");
 const {data:auth,error:authError}=await client.auth.getUser();
 if(authError||!auth.user)throw Error("Your invitation has expired. Open the invitation email again.");
 const {data:member,error:memberError}=await client.from("dcc_members")
   .select("user_id").eq("user_id",auth.user.id).maybeSingle();
 if(memberError||!member)throw Error("This account has not been approved for DCC.");
 const {error:passwordError}=await client.auth.updateUser({password});
 if(passwordError)throw passwordError;
 const {error:nameError}=await client.rpc("dcc_choose_username",{chosen_username:chosen});
 if(nameError)throw Error(nameError.code==="23505"?"That username is already taken. Choose another.":nameError.message);
 await connect();
}
async function updateUsername(username){
 assertReady();
 const chosen=String(username||"").trim().toLowerCase();
 const {error}=await client.rpc("dcc_choose_username",{chosen_username:chosen});
 if(error)throw Error(error.code==="23505"?"That username is already taken.":error.message);
 await connect();
}
async function updatePassword(password){
 assertReady();
 if(typeof password!=="string"||password.length<12||password.length>128)
   throw Error("Password must be between 12 and 128 characters.");
 const {error}=await client.auth.updateUser({password});
 if(error)throw error;
}
// Google is an optional sign-in method alongside username/password.
// The signed-in identity must still be on the administrator-approved dcc_members list.
async function signInWithGoogle(){
 if(!client||!configured)throw Error("Supabase has not been connected.");
 const current=new URL(window.location.href);
 if(!["https:","http:"].includes(current.protocol))throw Error("Use an HTTPS preview or a localhost development server.");
 current.search="";current.hash="";
 const {error}=await client.auth.signInWithOAuth({
   provider:"google",
   options:{redirectTo:current.toString(),queryParams:{prompt:"select_account"}}
 });
 if(error)throw error;
}
async function signOut(){
 connectionSerial++;
 if(!client)return;
 const {error}=await client.auth.signOut();
 if(error)throw error;
 clearLive();status("signed_out");
}
function assertReady(){if(!ready||!user)throw Error("Please sign in to the DCC workspace first.")}
function conflict(){const e=new Error("This entry changed in another account. Your changes were NOT saved. Close and reopen the entry to get the latest version.");e.name="DCCConflictError";throw e;}
async function save(kind,record,expectedVersion){
 assertReady();if(!["doc","act"].includes(kind))throw Error("Invalid record type");
 const id=record.id||"dcc-"+crypto.randomUUID();
 const payload={...record,id};
 delete payload._meta;
 if(kind==="doc"&&!String(payload.docNo||"").trim())throw Error("Document number required");
 if(expectedVersion!=null){
   const {data,error}=await client.from("dcc_records").update({payload,updated_by:user.id})
      .eq("id",id).eq("kind",kind).eq("version",expectedVersion).select("id,version").maybeSingle();
   if(error)throw error;
   if(!data)conflict();
 }else{
   const {error}=await client.from("dcc_records").insert({id,kind,payload,created_by:user.id,updated_by:user.id});
   if(error)throw error;
 }
 await load();return id;
}
async function remove(kind,id,expectedVersion){
 assertReady();
 const {data,error}=await client.from("dcc_records").delete().eq("id",id).eq("kind",kind).eq("version",expectedVersion).select("id").maybeSingle();
 if(error)throw error;
 if(!data)conflict();
 await load();
}
async function history(id){
 assertReady();
 const {data,error}=await client.from("dcc_audit").select("id,record_id,kind,action,actor_id,before_value,after_value,occurred_at").eq("record_id",id).order("occurred_at",{ascending:false}).limit(40);
 if(error)throw error;
 return data.map(a=>({...a,actor_name:getName(a.actor_id)}));
}
async function importMDL(records,commit=false){
 assertReady();const r=window.DCC_REQUESTS_CONFIG;if(!r||r.releasePending===true||r.mode==="disabled"||r.zoomMode==="disabled")throw Error("MDL import has not been activated.");const generation=connectionSerial,actor=user.id;
 if(!Array.isArray(records)||records.length<1||records.length>500)throw Error("Import 1–500 rows.");
 const {data,error}=await client.rpc("dcc_mdl_import_documents",{p_rows:records,p_commit:commit===true});
 if(error)throw Error(error.code==="PGRST202"?"MDL import setup is not installed yet. Ask DCC to apply mdl-import.sql.":error.message);
 if(generation!==connectionSerial||!ready||user?.id!==actor)throw Error("Your session changed. Reopen the workspace and check the register.");
 if(!Array.isArray(data)||data.length!==records.length||data.some((r,i)=>r.index!==i||!["ready","imported","duplicate","invalid"].includes(r.status)))throw Error("The import result could not be confirmed. Check the register before retrying.");
 if(commit)await load();
 return data;
}
async function importBackup(backup){
 assertReady();
 if(!Array.isArray(backup.documents)||!Array.isArray(backup.activities))throw Error("JSON must include documents and activities arrays");
 const items=[...backup.documents.map(x=>({kind:"doc",record:x})),...backup.activities.map(x=>({kind:"act",record:x}))];
 if(items.length>1000)throw Error("Import at most 1,000 items at a time.");
 let saved=0,skipped=0,errors=[];
 for(const {kind,record} of items){
   if(!record||typeof record!=="object"){skipped++;continue;}
   const id=record.id||"dcc-"+crypto.randomUUID();
   if(rows.has(id)){skipped++;continue;}
   try{await save(kind,{...record,id},null);saved++;}catch(e){errors.push(e.message||String(e));}
 }
 await load();
 return {saved,skipped,errors};
}
function setEditing(id){
 editedId=id||null;
 if(channel&&user)channel.track({user_id:user.id,editing:editedId,at:new Date().toISOString()}).catch(()=>{});
}
window.DCCCloud={configured,start,signIn,signInWithGoogle,signOut,finishSetup,updateUsername,updatePassword,save,remove,history,importBackup,importMDL,setEditing,refresh:load,reconnect:connect,getName,getMembers:()=>members,getRows:()=>rows,isReady:()=>ready,getUser:()=>user,getRequestClient:()=>ready&&user?client:null};
})();


