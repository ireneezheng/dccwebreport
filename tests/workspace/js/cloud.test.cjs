const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../../collab.js"),"utf8");
const A="account-a",B="account-b",memberA={user_id:A,display_name:"Irene",username:"irene"},memberB={user_id:B,display_name:"Colleague",username:"colleague"};
function harness(opts={}){
 const state={user:opts.user??null,members:opts.members||[memberA,memberB],records:new Map((opts.records||[]).map(r=>[r.id,structuredClone(r)])),audit:[],calls:[],statuses:[],data:[],presence:[],loginResponse:opts.loginResponse||{access_token:"test-access",refresh_token:"test-refresh"},delayLoad:null};
 let listener;
 const recordAudit=(action,id,before,after)=>state.audit.unshift({id:state.audit.length+1,record_id:id,kind:"doc",action,actor_id:state.user?.id,before_value:before,after_value:after,occurred_at:new Date().toISOString()});
 function qb(table){
  let op="select",filters=[],single=false,values,max=Infinity,after=null,orderKey=null;
  const q={
   select(){return q},order(k){orderKey=k;return q},limit(n){max=n;return q},gt(k,v){if(k==="id")after=v;return q},eq(k,v){filters.push([k,v]);return q},maybeSingle(){single=true;return q},
   update(v){op="update";values=v;return q},delete(){op="delete";return q},insert(v){op="insert";values=v;return q},
   then(resolve,reject){return Promise.resolve().then(async()=>{
    state.calls.push({table,op,filters:structuredClone(filters),values:values&&structuredClone(values)});
    if(table==="dcc_members"){const m=state.members.filter(x=>filters.every(([k,v])=>x[k]===v));return {data:single?m[0]||null:m,error:null}}
    if(table==="dcc_audit"){return {data:structuredClone(state.audit.filter(x=>filters.every(([k,v])=>x[k]===v))),error:null}}
    if(table!=="dcc_records")throw Error("Unknown table "+table);
    if(op==="select"){
     let items=[...state.records.values()];if(orderKey==="id")items.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);if(after!==null)items=items.filter(r=>r.id>after);const data=structuredClone(items.slice(0,max));
     if(state.delayLoad){const gate=state.delayLoad;state.delayLoad=null;await gate;}
     return {data,error:null}
    }
    if(op==="insert"){
     const id=values.id;if(state.records.has(id))return {error:{message:"duplicate ID"}};
     if(values.kind==="doc"&&[...state.records.values()].some(x=>x.kind==="doc"&&x.payload.docNo.trim().toLowerCase()===values.payload.docNo.trim().toLowerCase()))return {error:{message:"duplicate number"}};
     state.records.set(id,{...structuredClone(values),version:1,created_at:"2026-12-29T00:00:00Z",updated_at:"2026-12-29T00:00:00Z"});
     recordAudit("INSERT",id,null,values.payload);return {data:null,error:null}
    }
    const r=[...state.records.values()].find(x=>filters.every(([k,v])=>x[k]===v));
    if(!r)return {data:null,error:null};
    if(op==="delete"){state.records.delete(r.id);recordAudit("DELETE",r.id,r.payload,null);return {data:{id:r.id},error:null}}
    const next={...r,...structuredClone(values),version:r.version+1};state.records.set(r.id,next);recordAudit("UPDATE",r.id,r.payload,next.payload);return {data:{id:r.id,version:next.version},error:null}
   }).then(resolve,reject)}
  };return q;
 }
 const channel={handlers:{},on(event,filter,fn){this.handlers[event]=fn;return this},subscribe(cb){this.sub=cb;return this},presenceState(){return state.mockPresence||{}},track:async data=>{state.calls.push({track:data})}};
 const sdk={
  auth:{
   getUser:async()=>({data:{user:state.user},error:null}),
   onAuthStateChange:fn=>{listener=fn;return {data:{subscription:{unsubscribe(){}}}}},
   setSession:async session=>{state.calls.push({setSession:session});state.user=opts.loginUser||{id:A,identities:[{provider:"email"}]};return {error:null}},
   signInWithOAuth:async data=>{state.calls.push({oauth:data});return {error:null}},
   signOut:async()=>{state.user=null;listener?.("SIGNED_OUT");return {error:null}},
   updateUser:async data=>{state.calls.push({updateUser:data});return {error:null}}
  },
  from:qb,rpc:async(name,data)=>{state.calls.push({rpc:name,data});if(name==="dcc_choose_username"){state.members=state.members.map(m=>m.user_id===state.user?.id?{...m,username:data.chosen_username}:m);return {data:data.chosen_username,error:null}}throw Error("Unknown RPC")},
  realtime:{setAuth:async()=>{}},channel:(name,config)=>{state.calls.push({channel:name,config});return channel},removeChannel:async()=>{}
 };
 const window={DCC_CONFIG:opts.config===false?{}:{url:"https://qa.supabase.co",publishableKey:"sb_publishable_qa_test_only"},supabase:{createClient:(url,key,options)=>{state.calls.push({url,key,options});return sdk}},location:{href:"https://test.example/dcc/index.html?old=1#token"}};
 const context=vm.createContext({window,URL,crypto:globalThis.crypto,Date,Math,Map,setTimeout,clearTimeout,console,fetch:async(url,init)=>{
   state.calls.push({fetch:url,headers:init.headers,body:JSON.parse(init.body)});
   return {ok:opts.loginOK!==false,json:async()=>state.loginResponse};
 }});
 vm.runInContext(source,context);
 const cloud=window.DCCCloud;
 const start=()=>cloud.start({onData:x=>state.data.push(x),onStatus:x=>state.statuses.push(x),onPresence:x=>state.presence.push(x)});
 return {state,cloud,start,channel};
}
const last=x=>x.at(-1);
const json=x=>JSON.parse(JSON.stringify(x));
test("unconfigured, signed-out and uninvited accounts are denied appropriately",async()=>{
 const a=harness({config:false});await a.start();assert.equal(last(a.state.statuses).state,"setup");
 const b=harness();await b.start();assert.equal(last(b.state.statuses).state,"signed_out");
 await assert.rejects(b.cloud.save("doc",{docNo:"X"},null),/sign in/);
 const c=harness({user:{id:"outsider",identities:[{provider:"google"}]}});await c.start();
 assert.equal(last(c.state.statuses).state,"denied");assert.equal(c.cloud.isReady(),false);assert.equal(c.cloud.getRows().size,0);
});
test("username login normalizes name and uses the returned session; both login options preserved",async()=>{
 const h=harness();await h.start();await h.cloud.signIn(" Irene ","test-password");
 assert.equal(last(h.state.statuses).state,"ready");assert.equal(h.cloud.getUser().id,A);
 const call=h.state.calls.find(c=>c.fetch);assert.match(call.fetch,/dcc-username-login$/);assert.equal(call.body.username,"irene");
 assert.equal(call.headers.apikey,"sb_publishable_qa_test_only");
 assert.deepEqual(json(h.state.calls.find(c=>c.setSession).setSession),{access_token:"test-access",refresh_token:"test-refresh"});
 await h.cloud.signInWithGoogle();const oauth=h.state.calls.find(c=>c.oauth).oauth;
 assert.equal(oauth.provider,"google");assert.equal(oauth.options.redirectTo,"https://test.example/dcc/index.html");
 await h.cloud.signOut();assert.equal(last(h.state.statuses).state,"signed_out");assert.equal(h.cloud.isReady(),false);
 const bad=harness({loginOK:false,loginResponse:{error:"Invalid username or password"}});await bad.start();await assert.rejects(bad.cloud.signIn("irene","badpassword"),/Invalid username/);
 const incomplete=harness({loginResponse:{access_token:"missing-refresh"}});await incomplete.start();await assert.rejects(incomplete.cloud.signIn("irene","test-password"),/incomplete session/);
});
test("approved Google users can enter without username; email invitation must complete setup",async()=>{
 const google=harness({user:{id:A,identities:[{provider:"google"}]},members:[{user_id:A,display_name:"Irene",username:null}]});await google.start();
 assert.equal(last(google.state.statuses).state,"ready");
 const invited=harness({user:{id:A,identities:[{provider:"email"}]},members:[{user_id:A,display_name:"Irene",username:null}]});await invited.start();
 assert.equal(last(invited.state.statuses).state,"onboarding");
 await assert.rejects(invited.cloud.finishSetup("!wrong","valid-test-password"),/Username/);
 await assert.rejects(invited.cloud.finishSetup("irene","short"),/Password/);
 await invited.cloud.finishSetup(" Irene ","valid-test-password");
 assert.equal(last(invited.state.statuses).state,"ready");
 assert.equal(invited.state.calls.find(c=>c.rpc==="dcc_choose_username").data.chosen_username,"irene");
 await assert.rejects(invited.cloud.updatePassword("short"),/Password/);
 await invited.cloud.updateUsername(" Irene2 ");assert.equal(invited.cloud.getName(A),"irene2");
});
test("record CRUD uses optimistic versions and authoritative attribution, import and audit history",async()=>{
 const h=harness({user:{id:A,identities:[{provider:"email"}]}});await h.start();
 await assert.rejects(h.cloud.save("bad",{},null),/Invalid record type/);
 await assert.rejects(h.cloud.save("doc",{docNo:" "},null),/Document number required/);
 const id=await h.cloud.save("doc",{id:"doc1",docNo:"QA-001",title:"First",_meta:{version:999}},null);
 assert.equal(id,"doc1");assert.equal(h.state.records.get(id).payload._meta,undefined);assert.equal(last(h.state.data).documents[0]._meta.creator_name,"irene");
 await h.cloud.save("doc",{id,docNo:"QA-001",title:"Revised"},1);
 assert.equal(h.state.records.get(id).version,2);
 await assert.rejects(h.cloud.save("doc",{id,docNo:"QA-001",title:"Stale"},1),e=>e.name==="DCCConflictError");
 assert.equal(h.state.records.get(id).payload.title,"Revised");
 const activity=await h.cloud.save("act",{id:"act1",type:"Document Review",quantity:2},null);
 assert.equal(activity,"act1");assert.equal(last(h.state.data).activities.length,1);
 const result=await h.cloud.importBackup({documents:[{id,docNo:"QA-001"},{id:"doc2",docNo:"QA-002",title:"Imported"}],activities:[null]});
 assert.equal(result.saved,1);assert.equal(result.skipped,2);assert.equal(result.errors.length,0);
 await assert.rejects(h.cloud.remove("doc",id,1),e=>e.name==="DCCConflictError");
 await h.cloud.remove("doc",id,2);assert.equal(h.state.records.has(id),false);
 const history=await h.cloud.history(id);assert.ok(history.some(x=>x.action==="DELETE"&&x.actor_name==="irene"));
});
test("presence publishes editing state and realtime event reloads authoritative records",async()=>{
 const h=harness({user:{id:A,identities:[{provider:"email"}]}});await h.start();
 assert.equal(h.state.calls.find(c=>c.channel).config.config.private,true);
 h.cloud.setEditing("doc1");assert.equal(last(h.state.calls).track.editing,"doc1");
 h.state.mockPresence={a:[{user_id:A,editing:"doc1"}],b:[{user_id:B,editing:null},{user_id:B,editing:null}]};
 h.channel.handlers.presence();assert.equal(last(h.state.presence).length,2);
 h.state.records.set("other",{id:"other",kind:"doc",payload:{docNo:"QA-02",title:"Other account edit"},version:1,created_by:B,updated_by:B});
 h.channel.handlers.postgres_changes({});await new Promise(r=>setTimeout(r,250));
 assert.equal(last(h.state.data).documents[0]._meta.creator_name,"colleague");
});
test("an in-flight record refresh must not reopen or repopulate the workspace after sign-out",async()=>{
 const h=harness({user:{id:A,identities:[{provider:"email"}]},records:[{id:"doc",kind:"doc",payload:{docNo:"QA-001"},version:1,created_by:A,updated_by:A}]});
 await h.start();let release;h.state.delayLoad=new Promise(r=>{release=r});
 const pending=h.cloud.refresh();await new Promise(r=>setImmediate(r));await h.cloud.signOut();release();await pending;
 assert.equal(h.cloud.isReady(),false);
 assert.equal(h.cloud.getRows().size,0,"signed-out session must not retain stale private records");
 assert.equal(last(h.state.statuses).state,"signed_out","late async refresh must not reopen workspace");
});


test("all records are loaded across PostgREST 500-row pages",async()=>{
 const records=Array.from({length:1201},(_,i)=>({id:"doc-"+String(i).padStart(4,"0"),kind:"doc",payload:{docNo:"DOC-"+i},version:1}));
 const h=harness({user:{id:A,identities:[{provider:"email"}]},records});await h.start();
 assert.equal(h.cloud.getRows().size,1201);assert.equal(last(h.state.data).documents.length,1201);
});
