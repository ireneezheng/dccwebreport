// Integration test with production-version export libraries. Files are temporary
// synthetic test artifacts, not DCC records.
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),vm=require("node:vm"),{execFileSync}=require("node:child_process");
const XLSX=require("xlsx"),PptxGen=require("pptxgenjs");
const source=fs.readFileSync(path.join(__dirname,"../../../exports.js"),"utf8");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dcc-export-qa-"));
(async()=>{
 try{
  const window={};
  function Pptx(){const deck=new PptxGen();const write=deck.writeFile.bind(deck);deck.writeFile=({fileName})=>write({fileName:path.join(dir,fileName)});return deck}
  const shim={utils:XLSX.utils,writeFile:(book,name)=>XLSX.writeFile(book,path.join(dir,name))};
  vm.runInNewContext(source,{window,XLSX:shim,pptxgen:Pptx,alert:m=>{throw Error(m)},Date,Math,Number,String,Set,console});
  const db={documents:Array.from({length:24},(_,i)=>({docNo:"DOC-"+i,title:"Document "+i,category:"Report",status:"Draft",registered:"2026-12-29",owner:"QA"})),
   activities:Array.from({length:24},(_,i)=>({date:"2026-12-29",docNo:"ACT-"+i,type:"Document Review",quantity:1,minutes:2,status:i===23?"Ongoing":"Done"}))};
  const p={start:"2026-12-01",end:"2026-12-31"};
  window.DCCExports.excel(db,p,"monthly");await window.DCCExports.ppt(db,p,"monthly");
  const xlsx=path.join(dir,"DCC-Annual-2026.xlsx"),pptx=path.join(dir,"DCC-monthly-2026-12-01-2026-12-31.pptx");
  const workbook=XLSX.readFile(xlsx),log=XLSX.utils.sheet_to_json(workbook.Sheets["Activity Log"],{header:1}),summary=XLSX.utils.sheet_to_json(workbook.Sheets.Summary,{header:1});
  assert.equal(log.length,25);assert.ok(log.some(r=>r.includes("ACT-23")));assert.equal(summary.find(r=>r[0]==="Output quantity (incl. ongoing)")[1],24);
  const zipList=execFileSync("unzip",["-Z1",pptx],{encoding:"utf8"}).split("\n").filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x));
  assert.equal(zipList.length,9);
  const xml=zipList.map(n=>execFileSync("unzip",["-p",pptx,n],{encoding:"utf8"})).join("\n");
  assert.ok(xml.includes("DOC-23")&&xml.includes("ACT-23")&&xml.includes("(9 out of 9)"));
  console.log("PASS: real XLSX and PPTX files reopen, all rows exported and totals/page counts verified");
  const imp=require("../../../mdl-import.js"),bytes=fs.readFileSync(xlsx);
  const opened=await imp.read({name:"annual.xlsx",size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)},XLSX);
  const prepared=imp.prepare(opened.rows("Document Register"),1);
  const imported=imp.mapRows(prepared,imp.autoMap(prepared.headers));
  assert.equal(imported.length,24);assert.equal(imported[0].record.registered,"2026-12-29");assert.equal(imported[0].error,"");
  const wb=XLSX.utils.book_new(),sh=XLSX.utils.aoa_to_sheet([["No","Title","Registered","Rev"],["0001","Date cell",new Date("2026-12-29T00:00:00Z"),0]]);
  sh.C2.z="m/d/yy";sh.D2.z="00";XLSX.utils.book_append_sheet(wb,sh,"MDL");
  const actual=XLSX.write(wb,{type:"array",bookType:"xlsx"}),read=await imp.read({name:"date.xlsx",size:actual.byteLength,arrayBuffer:async()=>actual},XLSX);
  const parsed=imp.prepare(read.rows("MDL"),1),row=imp.mapRows(parsed,imp.autoMap(parsed.headers))[0];
  assert.equal(row.record.docNo,"0001");assert.equal(row.record.registered,"2026-12-29");assert.equal(row.record.revision,"00");assert.equal(row.error,"");
  console.log("PASS: real exported MDL round-trip, Excel date cell and padded document/revision values");
  const mdl=require("../../../services.js");
  const reg=[{serviceType:"mou",docNo:"0001",registered:"2027-01-01",title:"MOU QA",to:"Partner",owner:"QA"},{serviceType:"mom",docNo:"OLD",registered:"2026-12-31",title:"Previous year"}];
  mdl.exportMDL(reg,{start:"2027-01-01",end:"2027-01-31"},shim);
  const mdlFile=XLSX.readFile(path.join(dir,"MDL-2027-01-01-2027-01-31.xlsx"),{cellNF:true});
  assert.equal(mdlFile.Sheets.MOU.B9.v,"0001");
  assert.equal(mdlFile.Sheets.MOU.D9.t,"n");
  assert.equal(mdlFile.Sheets.MOU.D9.z,"dd-mm-yyyy");
  assert.equal(mdlFile.Sheets.MOU.D9.v,46388);
  assert.equal(mdlFile.Sheets.MOM.B9,undefined);
  const monitoring=XLSX.utils.sheet_to_json(mdlFile.Sheets["Monitoring Status (2)"],{header:1});
  assert.equal(monitoring.at(-1).at(-1),1);
  console.log("PASS: actual MDL service workbook opens with reference headers, real Excel dates and matching monitoring totals");

 }finally{fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exit(1)});

