const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../../exports.js"),"utf8");
const docs=[
 {docNo:"D1",title:"December first",registered:"2026-12-01",completed:"2026-12-28",status:"Approved"},
 {docNo:"D2",title:"December pending",registered:"2026-12-29",status:"Pending Approval"},
 {docNo:"D3",title:"Prior year",registered:"2025-12-29",completed:"2025-12-30",status:"Approved"},
 {docNo:"D4",title:"Completed December from November",registered:"2026-11-25",completed:"2026-12-02",status:"Distributed"}
];
const activities=[
 {date:"2026-12-28",type:"Document Review",docNo:"D1",quantity:3,minutes:25,status:"Done"},
 {date:"2026-12-29",type:"Document Review",docNo:"D2",quantity:2,minutes:10,status:"Ongoing"},
 {date:"2026-01-01",type:"Document Registration",docNo:"D4",quantity:5,minutes:50,status:"Done"},
 {date:"2025-12-29",type:"Document Review",docNo:"D3",quantity:9,minutes:90,status:"Done"}
];
const db={documents:docs,activities},dec={start:"2026-12-01",end:"2026-12-31"};
function harness(){
 const captures={excel:null,ppt:null,alerts:[]};
 const XLSX={utils:{book_new:()=>({sheets:{}}),aoa_to_sheet:rows=>({rows:JSON.parse(JSON.stringify(rows))}),book_append_sheet:(book,sh,name)=>book.sheets[name]=sh},writeFile:(book,name)=>captures.excel={book,name}};
 class Ppt {
  constructor(){this.ShapeType={rect:"rect",roundRect:"roundRect"};this.slides=[]}
  addSlide(){const slide={texts:[],shapes:[],addText(text,opts){this.texts.push({text,opts})},addShape(type,opts){this.shapes.push({type,opts})}};this.slides.push(slide);return slide}
  writeFile(args){captures.ppt={args,slides:this.slides};return Promise.resolve()}
 }
 const window={},context=vm.createContext({window,XLSX,pptxgen:Ppt,alert:m=>captures.alerts.push(m),Date,Math,Number,String,Set,console});
 vm.runInContext(source,context);return {api:window.DCCExports,captures};
}
const metric=(rows,name)=>rows.find(x=>x[0]===name)?.[1];
const slideTexts=s=>s.texts.map(x=>x.text);
test("annual Excel summary filters dates and counts ongoing output, monthly grouping and dates",()=>{
 const {api,captures}=harness();api.excel(db,dec,"monthly");
 const {book,name}=captures.excel;assert.equal(name,"DCC-Annual-2026.xlsx");
 const summary=book.sheets.Summary.rows;
 assert.equal(metric(summary,"Registered documents"),3);assert.equal(metric(summary,"Completed documents"),2);
 assert.equal(metric(summary,"Work entries"),3);assert.equal(metric(summary,"Ongoing entries"),1);
 assert.equal(metric(summary,"Output quantity (incl. ongoing)"),10);assert.equal(metric(summary,"Minutes recorded"),85);
 const december=summary.find(x=>x[0]==="Dec");assert.deepEqual(december,["Dec",2,2,2,1,5,35]);
 assert.deepEqual(summary.find(x=>x[0]==="Jan"),["Jan",0,0,1,0,5,50]);
 const log=book.sheets["Activity Log"].rows;assert.equal(log.length,4);assert.ok(log.some(x=>x[0]==="29-12-2026"&&x[5]==="Ongoing"));
 assert.ok(!log.some(x=>x[0]==="29-12-2025"));
 assert.ok(book.sheets["Monthly Breakdown"].rows.some(x=>x[0]==="Dec"&&x[1]==="Document Review"&&x[2]===2&&x[3]===5&&x[4]===35));
});
test("monthly PowerPoint includes selected period, summary, final totals and correct pagination",async()=>{
 const {api,captures}=harness();await api.ppt(db,dec,"monthly");const {slides,args}=captures.ppt;
 assert.equal(args.fileName,"DCC-monthly-2026-12-01-2026-12-31.pptx");assert.equal(slides.length,5);
 assert.ok(slideTexts(slides[0]).includes("01-12-2026 – 31-12-2026"));
 const summary=slideTexts(slides[1]);assert.ok(summary.includes("(2 out of 5)"));assert.ok(summary.includes("Summary"));
 const totals=slideTexts(slides.at(-1));assert.ok(totals.includes("(5 out of 5)"));
 const i=totals.indexOf("Total output quantity");assert.equal(totals[i+1],"5");
 const documents=slideTexts(slides[2]);assert.ok(documents.includes("D1")&&documents.includes("D2"));assert.ok(!documents.includes("D3"));
 const work=slideTexts(slides[3]);assert.ok(work.includes("28-12-2026")&&work.includes("29-12-2026")&&work.includes("Ongoing")&&!work.includes("01-01-2026"));
});
test("empty PPT omits detailed data slides but retains summary and final totals",async()=>{
 const {api,captures}=harness();await api.ppt({documents:[],activities:[]},{start:"2026-11-01",end:"2026-11-30"},"monthly");
 assert.equal(captures.ppt.slides.length,3);
 assert.ok(slideTexts(captures.ppt.slides[1]).includes("Summary"));assert.ok(slideTexts(captures.ppt.slides[2]).includes("Final Totals"));
});
test("weekly PPT includes both years when the selected week crosses New Year",async()=>{
 const {api,captures}=harness();await api.ppt({documents:[],activities:[
   {date:"2026-12-26",type:"Document Review",quantity:100,minutes:100,status:"Done"},
   {date:"2026-12-27",type:"Document Review",quantity:2,minutes:12,status:"Done"},
   {date:"2027-01-02",type:"Document Review",quantity:3,minutes:18,status:"Ongoing"},
   {date:"2027-01-03",type:"Document Review",quantity:100,minutes:100,status:"Done"}
 ]},{start:"2026-12-27",end:"2027-01-02"},"weekly");
 const totals=slideTexts(captures.ppt.slides.at(-1));assert.equal(totals[totals.indexOf("Total output quantity")+1],"5");
 const detail=slideTexts(captures.ppt.slides[2]);assert.ok(detail.includes("27-12-2026")&&detail.includes("02-01-2027")&&!detail.includes("03-01-2027"));
});
test("PowerPoint exports all document and activity rows, including entries beyond the first 11",async()=>{
 const {api,captures}=harness(),big={documents:Array.from({length:24},(_,i)=>({docNo:"DOC-"+i,title:"Doc "+i,registered:"2026-12-29",status:"Draft"})),activities:Array.from({length:24},(_,i)=>({date:"2026-12-29",type:"Document Review",docNo:"ACT-"+i,quantity:1,minutes:1,status:"Done"}))};
 await api.ppt(big,dec,"monthly");
 const slides=captures.ppt.slides,all=slides.flatMap(slideTexts);
 for(let i=0;i<24;i++){assert.ok(all.includes("DOC-"+i),"missing document "+i);assert.ok(all.includes("ACT-"+i),"missing activity "+i);}
 assert.equal(slides.length,9);assert.ok(slideTexts(slides.at(-1)).includes("(9 out of 9)"));
});
