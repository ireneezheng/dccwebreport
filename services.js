/* DCC service registry: Word MDL review is authoritative for its eight
   registers; the remaining monitoring categories come from MDL 2027.xlsx. */
(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.DCCServices=api})(typeof window!=="undefined"?window:globalThis,()=>{
"use strict";
const f=(key,label,required=false,type="text")=>({key,label,required,type});
const no=label=>f("docNo",label,true), subject=label=>f("title",label,true), date=(label="Date")=>f("registered",label,true,"date"), owner=label=>f("owner",label,true), remark=f("remarks","Remarks"), hard=f("hardCopy","Hard Copy"), rack=f("rackNo","Rack No."), book=f("bookNo","Book No.");
const basic=[no("Document No."),date(),subject("Document Subject"),owner("Prepared By"),hard,rack,remark];
const trans=[date(),f("attachmentQuantity","Attachment / Quantity",true),f("relatedDocumentNo","Document / Letter No.",true),subject("Subject / Document Title"),f("attachment","Attachment"),f("purpose","Purpose"),f("attentionTo","Attention To")];
const transEnd=[book,f("volumeNo","Volume No."),remark];
const letter=[no("Letter No."),f("to","To",true),date(),subject("Letter Subject"),f("purpose","Purpose"),f("sentBy","Sent by"),owner("Prepared"),f("copyTo","Copy To"),f("attentionTo","Attention To"),f("replyLetter","Reply Letter"),f("replyDate","Reply Date",false,"date"),f("mdlStatus","Status"),book,rack,remark,f("keyword","Tag / Keyword for search Document"),f("extraRemark","Remark")];
const inspect=[no("Document No."),f("from","From",true),date(),subject("Document Subject"),owner("Received By"),hard,book,rack,remark];
const def=(id,label,sheet,fields,format="",example="",pattern=null,group=label)=>({id,label,sheet,fields,format,example,pattern,group});
const defs=[
 def("trans-out","Transmittal Outgoing","TRANSMITTAL OUTGOING",[no("Transmittal No."),f("to","To",true),...trans,...transEnd],"SLK-KTG1-DT-ST-[DEST]-YYYY-NNNN","SLK-KTG1-DT-ST-GEN-2024-0082",/^SLK-KTG1-DT-ST-[A-Z0-9]+-\d{4}-\d{4}$/,"Transmittal"),
 def("trans-in","Transmittal Incoming","TRANSMITTAL INCOMING",[no("Transmittal No."),f("from","From",true),...trans,f("returnDate","Return Transmittal Date",false,"date"),f("receivedBy","Received By"),f("mdlStatus","Status"),...transEnd],"Record exactly as shown on sender’s document","","","Transmittal"),
 def("contract","Agreement / Contract Register","CONTRACT",[f("company","Company Name",true),date("Contract Start Date"),subject("Contract Description"),no("Contract No."),f("endDate","Contract End Date",true,"date"),...Array.from({length:4},(_,i)=>f("addendum"+(i+1),"Addendum No. "+(i+1))),remark],"Record the signed agreement number"),
 def("ncr","Non-Conformance Report (NCR)","NCR",basic,"SLK-KTG1-ST-NCR-[DEPT]-[VENDOR]-MMYYYY-NNNN","SLK-KTG1-ST-NCR-MNT-DFE-122026-0001",/^SLK-KTG1-ST-NCR-[A-Z0-9]+-[A-Z0-9]+-(0[1-9]|1[0-2])\d{4}-\d{4}$/),
 def("memo","Internal Memo","INT MEMO",[no("Memo No."),date(),subject("Memo Subject"),f("participant","Participant",true),owner("Prepared By"),hard,rack,remark],"SLK-KTG1-ST-MEMO-[DEPT]-INT-YYYY-NNNN","SLK-KTG1-ST-MEMO-MGM-INT-2023-0041",/^SLK-KTG1-ST-MEMO-[A-Z0-9]+-INT-\d{4}-\d{4}$/),
 def("mom","Minutes of Meeting (MOM)","MOM",[no("MOM No."),date(),subject("MOM Subject"),f("participant","Participant",true),owner("Prepared By"),hard,rack,remark],"SLK-KTG1-MOM-[TYPE]-[DEPT]-YYYY-NNN","SLK-KTG1-MOM-INT-MGM-2023-296",/^SLK-KTG1-MOM-(INT|EXT)-[A-Z0-9]+-\d{4}-\d{3}$/),
 def("moc","Management of Change (MOC)","MOC",[no("MOC No."),date(),subject("MOC Subject"),owner("Initiator"),hard,rack,remark],"SLK-KTG1-GEN-ST-MOC-[DEPT]-YYYY-[ROMAN MONTH]-NNN","SLK-KTG1-GEN-ST-MOC-ELC-2024-VI-001",/^SLK-KTG1-GEN-ST-MOC-[A-Z0-9]+-\d{4}-(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)-\d{3}$/),
 def("mou","Memorandum of Understanding (MOU)","MOU",[no("Letter No."),f("to","To",true),date(),subject("Subject"),owner("Prepared By")],"Enter assigned letter number; format pending confirmation"),
 def("letter-out","Letter Out","LETTER OUT",letter),
 def("letter-in","Letter In","LETTER IN",[no("Letter No."),f("from","From",true),date(),subject("Letter Subject"),f("sentBy","Sent by"),f("receivedBy","Received/To"),hard,f("replyFromSLK","Reply Letter from SLK"),f("replyDate","Date",false,"date"),f("mdlStatus","Status"),f("slkReplyLetter","SLK Reply Letter"),f("slkReplyDate","Date",false,"date"),f("slkReplyStatus","Status"),remark]),
 def("moa","MOA","MOA",letter.slice(0,-1)),
 def("warranty","Warranty","WARRANTY",basic),
 def("fs","Feasibility Study (FS)","FS",basic,"SLK-KTG1-FS-YYYY-NNN","SLK-KTG1-FS-2027-001",/^SLK-KTG1-FS-\d{4}-\d{3}$/),
 def("inspection","Inspection Report (RFI)","INSPECTION REPORT",inspect),
 def("icr","ICR","ICR",basic),
 def("plan","Plan","PLAN",basic),
 def("assignment","Surat Tugas","SURAT TUGAS",basic),
 def("decree","Surat Keputusan","Surat Keputusan",basic),
 def("budget","Transfer Budget","Transfer Budget",basic),
 def("attorney","Attorney","Attorney",[no("Letter No."),f("reason","Reason"),date(),subject("Subject"),f("purpose","Purpose"),remark,f("copyTo","Copy To"),f("attentionTo","Attention To"),f("replyLetter","Reply Letter"),f("replyDate","Date",false,"date"),f("mdlStatus","Status"),book,rack,f("extraRemark","Remarks"),f("keyword","Tag / Keyword for search Document")]),
 def("ba","Berita Acara","BERITA ACARA",inspect),
 def("fepe","FEPE","FEPE",basic),
 def("das","DAS","DAS",inspect.map(x=>x.key==="docNo"?no("Document DAS No."):x))
];
// Public request eligibility is separate from the internal MDL registry.
const publicRequestIds=new Set(["ncr","memo","mom","moc","mou","fs"]);
const publicRequestDefs=defs.filter(d=>publicRequestIds.has(d.id));
const byId=id=>defs.find(d=>d.id===id);
function serviceOf(d){
 if(byId(d.serviceType))return d.serviceType;
 if(d.category==="Letter / Correspondence"||d.sourceRequestId){
  if(d.direction==="Incoming")return "letter-in";
  if(d.direction==="Outgoing")return "letter-out";
 }
 if(d.category==="Contract / Agreement")return "contract";
 return "";
}
const serviceDate=d=>d.letterDate||d.registered||"";
const inRange=(d,r)=>serviceDate(d)>=r.start&&serviceDate(d)<=r.end;
const selected=(docs,r,id)=>docs.filter(d=>inRange(d,r)&&(!id||serviceOf(d)===id)).sort((a,b)=>serviceDate(a).localeCompare(serviceDate(b))||String(a.docNo).localeCompare(String(b.docNo)));
function value(d,key){if(key==="registered")return serviceDate(d);return d[key]??""}
function validate(id,raw,{checkNumber=true}={}){
 const def=byId(id);if(!def)return "Select a service.";
 for(const x of def.fields){const v=String(raw[x.key]??"").trim();if(x.required&&!v)return x.label+" is required."}
 if(raw.endDate&&raw.endDate<raw.registered)return "Contract end date cannot precede start date.";
 if(checkNumber&&def.pattern instanceof RegExp){
  if(!def.pattern.test(raw.docNo))return "Use the document number format: "+def.format;
  const year=raw.registered.slice(0,4),month=Number(raw.registered.slice(5,7)),roman=["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"][month-1];
  const parts=raw.docNo.split("-");
  if(id==="ncr"&&parts.at(-2)!==String(month).padStart(2,"0")+year)return "Number month and year must match Date.";
  if(id==="moc"&&(parts.at(-3)!==year||parts.at(-2)!==roman))return "Number year and Roman month must match Date.";
  if(["trans-out","memo","mom","fs"].includes(id)&&parts.at(-2)!==year)return "Number year must match Date.";
 }
 return "";
}
const monitoringGroups=["MOC","Letter Out","Letter In","MOA","MOM","Warranty","FS","MOU","Internal Memo","Inspection Report","Transmittal","Agreement / Contract","NCR","Other MDL services","Other documents"];
const aliases={moc:"MOC","letter-out":"Letter Out","letter-in":"Letter In",moa:"MOA",mom:"MOM",warranty:"Warranty",fs:"FS",mou:"MOU",memo:"Internal Memo",inspection:"Inspection Report","trans-out":"Transmittal","trans-in":"Transmittal",contract:"Agreement / Contract",ncr:"NCR"};
const groupOf=d=>aliases[serviceOf(d)]||(serviceOf(d)?"Other MDL services":"Other documents");
function monitor(docs,r,periods){
 const records=selected(docs,r);
 const counts=Object.fromEntries(monitoringGroups.map(g=>[g,0]));
 for(const d of records)counts[groupOf(d)]++;
 const rows=periods.map(p=>{const values=Object.fromEntries(monitoringGroups.map(g=>[g,0]));for(const d of records)if(serviceDate(d)>=p.s&&serviceDate(d)<=p.e)values[groupOf(d)]++;return {...p,values,total:Object.values(values).reduce((a,b)=>a+b,0)}});
 return {counts,rows,total:records.length};
}
function days(r){let out=[];for(let s=r.start;s<=r.end;s=new Date(Date.parse(s+"T00:00:00Z")+864e5).toISOString().slice(0,10))out.push({label:s,s,e:s});return out}
function exportBook(docs,r,XLSX){
 const w=XLSX.utils.book_new();
 const add=(name,rows,headersAt)=>{const sheet=XLSX.utils.aoa_to_sheet(rows);const headers=rows[headersAt];sheet["!cols"]=headers.map((h,i)=>({wch:i===0?8:Math.min(52,Math.max(16,String(h).length+4,...rows.slice(headersAt+1,headersAt+101).map(row=>String(row[i]??"").length+2)))}));if(headersAt===7){sheet["!merges"]=[{s:{r:5,c:1},e:{r:5,c:headers.length-1}}];sheet["!autofilter"]={ref:"A8:"+XLSX.utils.encode_col(headers.length-1)+Math.max(8,rows.length)}}XLSX.utils.book_append_sheet(w,sheet,name);return sheet};
 const cellDate=v=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return v;return {t:"n",v:Date.parse(v+"T00:00:00Z")/864e5+25569,z:"dd-mm-yyyy"}};
 for(const d of defs){
  const rows=[[],["","","PROJECT",""," : KALTENG-1  2X100 MW CFSPP"],["","","LOCATION",""," : KALIMANTAN TENGAH, PALANGKARAYA"],[],["Reporting period",r.start+" – "+r.end],["",d.label.toUpperCase()],[],["No.",...d.fields.map(x=>x.label)]];
  selected(docs,r,d.id).forEach((record,i)=>rows.push([i+1,...d.fields.map(x=>x.type==="date"?cellDate(value(record,x.key)):value(record,x.key))]));
  add(d.sheet,rows,7);
 }
 const other=selected(docs,r).filter(d=>!serviceOf(d));
 add("OTHER DOCUMENTS",[[],["","","PROJECT",""," : KALTENG-1  2X100 MW CFSPP"],["","","LOCATION",""," : KALIMANTAN TENGAH, PALANGKARAYA"],[],["Reporting period",r.start+" – "+r.end],["","OTHER DOCUMENTS"],[],["No.","Document No.","Title","Category","Direction","Registered","Status","Owner","Department","Remarks"],...other.map((d,i)=>[i+1,d.docNo,d.title,d.category,d.direction,cellDate(serviceDate(d)),d.status,d.owner,d.department,d.remarks])],7);
 const m=monitor(docs,r,days(r));add("Monitoring Status (2)",[["Monitoring Status"],["Reporting period",r.start+" – "+r.end],[],["No","Dated",...monitoringGroups,"Total"],...m.rows.map((p,i)=>[i+1,cellDate(p.s),...monitoringGroups.map(g=>p.values[g]),p.total]),["","Total",...monitoringGroups.map(g=>m.counts[g]),m.total]],3);
 return w;
}
function exportMDL(docs,r,XLSX){if(!XLSX?.utils)throw Error("Excel library unavailable. Reload the page.");const w=exportBook(docs,r,XLSX);XLSX.writeFile(w,"MDL-"+r.start+"-"+r.end+".xlsx");return w}
return {defs,publicRequestDefs,byId,serviceOf,serviceDate,selected,value,validate,monitor,monitoringGroups,days,exportBook,exportMDL};
});
