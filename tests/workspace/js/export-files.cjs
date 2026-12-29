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
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exit(1)});
