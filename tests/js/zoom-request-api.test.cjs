const test=require("node:test"),assert=require("node:assert/strict"),api=require("../../request-zoom-api.js");
test("live mode is independently enabled and bound to approved project",()=>{
 globalThis.DCC_REQUESTS_CONFIG={mode:"live",zoomMode:"demo",approvedProjectUrl:"https://test.supabase.co",turnstileSiteKey:"test"};globalThis.DCC_CONFIG={url:"https://test.supabase.co",publishableKey:"sb_publishable_test"};
 assert.throws(api.config,/disabled/);globalThis.DCC_REQUESTS_CONFIG.zoomMode="live";assert.equal(api.config().url,"https://test.supabase.co");
 globalThis.DCC_CONFIG.url="https://wrong.supabase.co";assert.throws(api.config,/approved/);
 globalThis.DCC_CONFIG.url="https://test.supabase.co";
});
test("private links contain independent random access code in fragment only; wrong origin/path rejected",()=>{
 const c=api.credentials(),d=api.credentials(),base="https://test.example/request-zoom.html?cache=1";assert.notEqual(c.token,d.token);assert.match(c.token,/^[a-f0-9]{64}$/);
 const link=api.privateLink(c,base);assert.equal(new URL(link).search,"");assert.deepEqual(api.parseLink(link,base),c);
 assert.equal(api.parseLink(link.replace("test.example","evil.example"),base),null);assert.equal(api.parseLink(link.replace("request-zoom.html","index.html"),base),null);assert.equal(api.parseLink(link.replace("#","?"),base),null);
});
test("RPC uses version guard, account settings and allocated-resource conflict check",async()=>{
 const calls=[],row={id:"one",version:3,payload:{date:"2027-01-01",start:"09:00",end:"10:00",title:"Test"},account_id:"a",status:"Approved",history:[]};
 const client={rpc:async(n,p)=>{calls.push([n,p]);return {data:n==="dcc_zoom_admin_queue"?[row]:n==="dcc_zoom_accounts_list"?[{id:"a",active:true}]:row,error:null}}};
 assert.equal((await api.queue(client))[0].accountId,"a");await api.action(client,api.mapRecord(row),"cancel","reason");assert.deepEqual(calls.at(-1),["dcc_zoom_admin_action",{p_id:"one",p_version:3,p_action:"cancel",p_reason:"reason"}]);
 await api.reviseSchedule(client,api.mapRecord(row),{date:"2027-01-01",start:"11:00",end:"12:00"},"Agreed on WhatsApp");assert.deepEqual(calls.at(-1),["dcc_zoom_admin_revise_schedule",{p_id:"one",p_version:3,p_date:"2027-01-01",p_start:"11:00",p_end:"12:00",p_reason:"Agreed on WhatsApp"}]);
 await api.saveAccount(client,"a","Host A",false);assert.deepEqual(calls.at(-1),["dcc_zoom_account_save",{p_id:"a",p_label:"Host A",p_active:false}]);
 const accounts=[{id:"a",active:true},{id:"b",active:true},{id:"c",active:false}];
 assert.deepEqual(api.freeAccounts(accounts,[api.mapRecord(row)],{id:"two",date:"2027-01-01",start:"09:30",end:"10:30"}).map(a=>a.id),["b"]);
 assert.deepEqual(api.freeAccounts(accounts,[api.mapRecord(row)],{id:"two",date:"2027-01-01",start:"10:00",end:"11:00"}).map(a=>a.id),["a","b"]);
});
test("manual Zoom invitation parses attendee link, matching meeting ID and passcode; excludes start tokens and arbitrary domains",async()=>{
 const u="https://us06web.zoom.us/j/12345678901?pwd=TEST_ONLY";
 assert.deepEqual(api.parseInvitation("Join Zoom Meeting\n"+u+"\nMeeting ID: 123 4567 8901\nPasscode: test-pass"),{joinUrl:u,meetingId:"12345678901",passcode:"test-pass"});
 assert.equal(api.parseInvitation(u).passcode,"");
 for(const x of ["https://evil.example/j/12345678901","https://zoom.us/s/12345678901?zak=host","https://zoom.us/j/12345678901?zak=host",u+"\nMeeting ID: 99999999999",u+"\nhttps://zoom.us/j/12345678902"])assert.throws(()=>api.parseInvitation(x));
 const calls=[],row={id:"one",version:3,payload:{title:"Test"},status:"Approved",manual_meeting:{join_url:u,meeting_id:"12345678901",passcode:"test-pass"}};
 const r=await api.saveInvitation({rpc:async(n,p)=>{calls.push([n,p]);return {data:row,error:null}}},{id:"one",version:2},api.parseInvitation(u));
 assert.equal(r.manualMeeting.joinUrl,u);assert.deepEqual(calls[0],["dcc_zoom_save_manual_meeting",{p_id:"one",p_version:2,p_join_url:u,p_meeting_id:"12345678901",p_passcode:""}]);
});
test("legacy Zoom contact numbers are not mapped into the admin UI",()=>{
 const row={id:"one",version:1,payload:{title:"Meeting",whatsapp:"6281200000000"},history:[]};
 const mapped=api.mapRecord(row);assert.equal(mapped.title,"Meeting");assert.equal(Object.hasOwn(mapped,"whatsapp"),false);
});
