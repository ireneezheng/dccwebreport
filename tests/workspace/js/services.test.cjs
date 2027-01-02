const test=require("node:test"),assert=require("node:assert/strict"),mdl=require("../../../services.js");
const range={start:"2027-01-01",end:"2027-01-31"};
test("all Word register fields and mandatory counts are faithfully represented",()=>{
 const expected={"trans-out":[13,7],"trans-in":[16,7],contract:[11,6],ncr:[8,5],memo:[9,6],mom:[9,6],moc:[8,5],mou:[6,6]};
 for(const [id,[all,required]] of Object.entries(expected)){
  const s=mdl.byId(id);assert.equal(s.fields.length+1,all,id);assert.equal(s.fields.filter(f=>f.required).length+1,required,id);
 }
 assert.equal(mdl.byId("trans-in").fields[1].label,"From");
 assert.ok(mdl.byId("trans-in").fields.some(f=>f.key==="returnDate"));
});
test("numbering format and period are validated; manual numbering remains permitted",()=>{
 for(const id of ["trans-out","ncr","memo","mom","moc","fs"]){
  const s=mdl.byId(id),raw=Object.fromEntries(s.fields.map(f=>[f.key,"sample"]));
  raw.docNo=s.example;raw.registered=({ "trans-out":"2024-01-01",ncr:"2026-12-01",memo:"2023-01-01",mom:"2023-01-01",moc:"2024-06-01",fs:"2027-01-01"})[id];
  assert.equal(mdl.validate(id,raw),"",id);assert.ok(mdl.validate(id,{...raw,registered:"2028-02-01"}));assert.ok(mdl.validate(id,{...raw,docNo:"invalid"}));assert.equal(mdl.validate(id,{...raw,docNo:"legacy"},{checkNumber:false}),"");
 }
 assert.equal(mdl.validate("mou",{docNo:"Assigned",to:"PLN",registered:"2027-01-01",title:"MOU",owner:"DCC"}),"");
 assert.match(mdl.validate("contract",{company:"ACME",docNo:"C-1",registered:"2027-01-01",title:"Contract",endDate:"2026-12-31"}),/cannot precede/);
});
const docs=[
 {serviceType:"trans-out",docNo:"OUT",registered:"2027-01-01",title:"Transmittal out",to:"PLN"},
 {serviceType:"trans-in",docNo:"IN",registered:"2027-01-02",title:"Transmittal in",from:"PLN"},
 {serviceType:"mom",docNo:"MOM",registered:"2027-01-31",title:"Minutes"},
 {category:"Letter / Correspondence",direction:"Outgoing",sourceRequestId:"X",docNo:"LTR",registered:"2026-12-31",letterDate:"2027-01-03",title:"Letter"},
 {serviceType:"moc",docNo:"OLD",registered:"2026-12-31"},
 {category:"Report",docNo:"OTHER",registered:"2027-01-20"}
];
test("monitoring counts each record once, aggregates transmittal and honors letter issue date",()=>{
 const m=mdl.monitor(docs,range,mdl.days(range));assert.equal(m.total,5);assert.equal(m.counts.Transmittal,2);assert.equal(m.counts["Letter Out"],1);assert.equal(m.counts.MOM,1);assert.equal(m.counts.MOC,0);assert.equal(m.counts["Other documents"],1);assert.equal(m.rows.reduce((n,x)=>n+x.total,0),5);assert.equal(m.rows.at(-1).values.MOM,1);
 assert.equal(mdl.monitor([],range,mdl.days(range)).total,0);
});
test("MDL export has reference sheet headings and no prior year or template records",()=>{
 const XLSX={utils:{book_new:()=>({sheets:{}}),aoa_to_sheet:rows=>({rows}),book_append_sheet:(w,sheet,name)=>w.sheets[name]=sheet,encode_col:n=>String.fromCharCode(65+n)},writeFile:(w,n)=>{assert.equal(n,"MDL-2027-01-01-2027-01-31.xlsx")}};
 const w=mdl.exportMDL(docs,range,XLSX),out=w.sheets["TRANSMITTAL OUTGOING"].rows,inc=w.sheets["TRANSMITTAL INCOMING"].rows;
 assert.equal(out[7][2],"To");assert.equal(inc[7][2],"From");assert.equal(out[8][1],"OUT");assert.equal(inc[8][1],"IN");assert.equal(out[8][3].z,"dd-mm-yyyy");assert.equal(w.sheets.MOC.rows.length,8);assert.equal(w.sheets["LETTER OUT"].rows[8][1],"LTR");assert.equal(w.sheets["OTHER DOCUMENTS"].rows[8][1],"OTHER");assert.equal(w.sheets["Monitoring Status (2)"].rows.at(-1).at(-1),5);
});
test("completed FS is counted and exported in its own MDL sheet with generated row No.",()=>{
 const docs=[{serviceType:"fs",docNo:"SLK-KTG1-FS-2027-001",registered:"2027-01-02",title:"Study",owner:"QA",rackNo:"R1"}];
 assert.equal(mdl.monitor(docs,range,mdl.days(range)).counts.FS,1);
 const XLSX={utils:{book_new:()=>({sheets:{}}),aoa_to_sheet:rows=>({rows}),book_append_sheet:(w,sheet,name)=>w.sheets[name]=sheet,encode_col:n=>String.fromCharCode(65+n)}};
 const rows=mdl.exportBook(docs,range,XLSX).sheets.FS.rows;
 assert.deepEqual(rows[7],["No.","Document No.","Date","Document Subject","Prepared By","Hard Copy","Rack No.","Remarks"]);
 assert.equal(rows[8][0],1);assert.equal(rows[8][1],docs[0].docNo);assert.equal(rows[8][4],"QA");assert.equal(rows[8][6],"R1");
});
