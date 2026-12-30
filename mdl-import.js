/* Local spreadsheet parsing and explicit MDL field mapping. No upload of files. */
(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.DCCMDLImport=api})(typeof window!=="undefined"?window:globalThis,()=>{
"use strict";
const MAX_ROWS=500,MAX_BYTES=8*1024*1024;
const fields=[
 ["docNo","Document number",true,["Document No","Document Number","No","No Surat","Nomor Surat","No Dokumen","Nomor Dokumen"]],
 ["title","Title / subject",true,["Title","Subject","Judul","Perihal","Document Title"]],
 ["registered","Registration date",true,["Registered","Registration Date","Date","Tanggal","Tanggal Surat","Letter Date"]],
 ["category","Category",false,["Category","Type","Document Type","Jenis"]],
 ["direction","Direction",false,["Direction","Arah"]],
 ["revision","Revision",false,["Revision","Rev","Revisi"]],
 ["status","Status",false,["Status"]],
 ["owner","Owner / PIC",false,["Owner","PIC","Owner / PIC"]],
 ["department","Department",false,["Department","Dept","Departemen"]],
 ["approver","Approver",false,["Approver"]],
 ["due","Due date",false,["Due","Due Date"]],
 ["completed","Completion date",false,["Completed","Completion Date"]],
 ["remarks","Remarks",false,["Remarks","Notes","Keterangan"]]
];
const categories=["SOP / Procedure","Policy / Manual","Drawing","Technical Document","Report","Letter / Correspondence","Form / Template","Contract / Agreement","Other"];
const statuses=["Draft","Under Review","Pending Approval","Approved","Distributed","Returned","Archived","Superseded"];
const directions=["Internal","Incoming","Outgoing","Unspecified"];
const clean=x=>String(x??"").trim();
const normalize=x=>clean(x).toLowerCase().replace(/[^a-z0-9]/g,"");
function csv(text){
 text=String(text).replace(/^\ufeff/,"");
 const out=[];let row=[],cell="",quoted=false,closed=false;
 const push=()=>{row.push(cell);cell="";closed=false};
 const line=()=>{push();out.push(row);row=[];if(out.length>MAX_ROWS+20)throw Error("At most 500 data rows per import (plus header rows).")};
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++}else{quoted=false;closed=true}}else cell+=c;continue}
  if(c==='"'&&!cell&&!closed){quoted=true;continue}
  if(c===","){push();continue}
  if(c==="\r"||c==="\n"){if(c==="\r"&&text[i+1]==="\n")i++;line();continue}
  if(closed||c==='"')throw Error("Invalid CSV quoting. Save as comma-separated UTF-8 CSV.");
  cell+=c;
 }
 if(quoted)throw Error("Unclosed quoted CSV field.");
 if(cell||row.length||closed)line();
 return out;
}
async function read(file,XLSX){
 if(!file||file.size>MAX_BYTES)throw Error("Select an Excel or CSV file up to 8 MB.");
 if(/\.csv$/i.test(file.name)){const rows=csv(await file.text());return {names:["CSV"],rows:()=>rows};}
 if(!/\.xlsx$/i.test(file.name))throw Error("Use .xlsx or UTF-8 .csv.");
 if(!XLSX?.read)throw Error("Excel reader did not load. Reload or save as CSV.");
 const w=XLSX.read(await file.arrayBuffer(),{type:"array",sheetRows:MAX_ROWS+21,cellFormula:false,cellHTML:false,cellNF:true,dateNF:"yyyy-mm-dd"});
 return {names:w.SheetNames,rows:name=>{
  const sheet=w.Sheets[name];if(!sheet)throw Error("Choose a worksheet.");
  const ref=sheet["!fullref"]||sheet["!ref"];if(!ref)return [];
  const range=XLSX.utils.decode_range(ref);
  if(range.e.r>=MAX_ROWS+20||range.e.c>=100)throw Error("Worksheet is too large. Use up to 500 data rows, 20 header rows and 100 columns.");
  // Use displayed values so formatted revision and number strings are preserved.
  const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:false,defval:"",blankrows:true,range:{s:{r:0,c:0},e:range.e},dateNF:"yyyy-mm-dd"});
  for(let r=0;r<rows.length;r++)for(let c=0;c<rows[r].length;c++){
   const cell=sheet[XLSX.utils.encode_cell({r,c})];
   if(cell?.t==="n"&&cell.z&&XLSX.SSF?.is_date(cell.z)){
    const d=XLSX.SSF.parse_date_code(cell.v,{date1904:!!w.Workbook?.WBProps?.date1904});
    if(d)rows[r][c]=String(d.y).padStart(4,"0")+"-"+String(d.m).padStart(2,"0")+"-"+String(d.d).padStart(2,"0");
   }
  }
  return rows;
 }};
}
function prepare(rows,headerRow){
 const n=Number(headerRow);if(!Number.isInteger(n)||n<1||n>20||n>rows.length)throw Error("Choose a header row between 1 and 20.");
 const headers=rows[n-1].map(clean);
 if(!headers.some(Boolean)||headers.length>100)throw Error("Choose a valid header row (maximum 100 columns).");
 const body=rows.slice(n).map((v,i)=>({line:n+i+1,values:v})).filter(r=>r.values.some(v=>clean(v)));
 if(!body.length||body.length>MAX_ROWS)throw Error("Select a sheet with 1–500 non-empty data rows.");
 if(body.some(r=>r.values.length>100))throw Error("Maximum 100 columns.");
 return {headers,body};
}
function autoMap(headers){
 const normalized=headers.map(normalize),out={};
 for(const [key,label,required,aliases] of fields){const matches=normalized.map((h,i)=>aliases.some(a=>normalize(a)===h)&&h?i:-1).filter(i=>i>=0);out[key]=matches.length===1?matches[0]:-1;}
 return out;
}
function date(v){
 const s=clean(v);if(!s)return "";
 let t=s,m=s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
 if(m)t=m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0");
 if(!/^\d{4}-\d{2}-\d{2}$/.test(t)||!Number.isFinite(Date.parse(t+"T00:00:00Z"))||new Date(t+"T00:00:00Z").toISOString().slice(0,10)!==t)return null;
 return t;
}
function mapRows(prepared,mapping){
 const chosen=[];
 for(const [key,label,required] of fields){const c=Number(mapping[key]??-1);if(required&&!(Number.isInteger(c)&&c>=0&&c<prepared.headers.length))throw Error("Map "+label+".");if(c>=0){if(c>=prepared.headers.length||!Number.isInteger(c)||chosen.includes(c))throw Error("A spreadsheet column may only map to one field.");chosen.push(c);}}
 return prepared.body.map(({line,values})=>{
  const record={};let error="";
  for(const [key,label,required] of fields){const c=Number(mapping[key]??-1);let v=c>=0?clean(values[c]):"";
   if(["due","completed"].includes(key)&&/^[—–-]$/.test(v))v="";
   if(["registered","due","completed"].includes(key)){const d=date(v);if(d===null)error=error||"Invalid "+label+" (use DD-MM-YYYY or YYYY-MM-DD).";else v=d;}
   if(required&&!v)error=error||label+" is required.";
   const opts=key==="status"?statuses:key==="category"?categories:key==="direction"?directions:null;
   if(opts&&v){const match=opts.find(s=>s.toLowerCase()===v.toLowerCase());if(match)v=match;else error=error||"Unknown "+label+": "+v;}
   record[key]=v;
  }
  record.category ||= "Other";record.direction ||= "Unspecified";record.status ||= "Draft";
  if(record.docNo.length>240||record.title.length>500||Object.values(record).some(v=>v.length>4000))error=error||"Text exceeds the import limit.";
  return {line,record,error};
 });
}
return {fields,categories,statuses,directions,csv,read,prepare,autoMap,mapRows,date,MAX_ROWS};
});
