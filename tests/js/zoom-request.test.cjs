const test=require("node:test"),assert=require("node:assert/strict"),zoom=require("../../request-zoom.js");
const now=new Date("2026-12-30T02:00:00Z");
const raw={name:"Demo employee",department:"Technical",title:"Demo meeting",date:"2026-12-31",start:"09:00",end:"10:00",participants:"Sample teams",translator:"Yes",recording:"No",notes:"Demo"};
test("valid dates, WIB date floor, same-day time range and explicit requirements",()=>{
 assert.equal(zoom.create(raw,"A",now).status,"Pending Review");
 for(const changes of [{date:"2026-02-31"},{date:"2026-12-29"},{start:"10:00"},{end:"08:55"},{translator:""},{recording:"maybe"},{participants:" "}])assert.throws(()=>zoom.validate({...raw,...changes},now));
 assert.throws(()=>zoom.validate({...raw,notes:"x".repeat(401)},now));
});
test("overlap checks only approved meetings, allow adjacent time and reject duplicates",()=>{
 const a=zoom.create(raw,"A",now),b=zoom.create({...raw,start:"09:30",end:"10:30"},"B",now),c=zoom.create({...raw,start:"10:00",end:"11:00"},"C",now);
 const approved=zoom.transition([a,b,c],"A","approve",{now});
 assert.equal(zoom.conflicts(approved,b).length,1);
 assert.equal(zoom.conflicts(approved,c).length,0);
 assert.throws(()=>zoom.transition(approved,"B","approve",{now}),/overlaps/);
 assert.throws(()=>zoom.transition(approved,"A","approve",{now}),/pending/);
 const revised=zoom.transition(approved,"B","revise",{reason:"Adjust time",now});
 assert.equal(revised[1].status,"Revision Requested");
 assert.throws(()=>zoom.resubmit(revised,"A",raw,now),/revision/);
 const submitted=zoom.resubmit(revised,"B",{...b,start:"11:00",end:"12:00"},now);
 const final=zoom.transition(submitted,"B","approve",{now});
 assert.deepEqual(final[1].history.map(h=>h.title),["Submitted","Revision requested","Resubmitted","Approved"]);
 const cancelled=zoom.transition(final,"A","cancel",{reason:"No longer needed",now});
 assert.equal(zoom.conflicts(cancelled,b).length,0);
 assert.throws(()=>zoom.transition(cancelled,"A","cancel",{reason:"Again",now}),/already cancelled/);
 assert.equal(a.status,"Pending Review");
});
test("revision and cancellation reasons are required",()=>{
 const a=zoom.create(raw,"A",now);
 assert.throws(()=>zoom.transition([a],"A","revise",{now}),/reason/);
 assert.throws(()=>zoom.transition([a],"A","cancel",{reason:" ",now}),/reason/);
});
