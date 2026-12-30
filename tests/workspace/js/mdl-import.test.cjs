const test=require("node:test"),assert=require("node:assert/strict"),api=require("../../../mdl-import.js");
test("CSV handles BOM, escaped quotes, commas, multiline subjects and preserves leading zeros",()=>{
 const rows=api.csv('\ufeffDocument Number,Title,Registered,Rev\r\nABC-01,"A, ""quoted""\nsubject",31/12/2026,00\r\n');
 const p=api.prepare(rows,1),m=api.autoMap(p.headers),[r]=api.mapRows(p,m);
 assert.equal(r.record.title,'A, "quoted"\nsubject');assert.equal(r.record.revision,"00");
 assert.equal(r.record.registered,"2026-12-31");assert.equal(r.record.status,"Draft");assert.equal(r.error,"");
 assert.throws(()=>api.csv('one,"unfinished'),/Unclosed/);
});
test("header mapping, missing required fields, dates, enums and duplicate mapping validation",()=>{
 const p=api.prepare([["TITLE PAGE"],["ID","Judul","Tanggal","Status"],["ABC","Hello","31-02-2026","Approved"],["DEF","Good","2026-12-29","approved"]],2);
 const m=api.autoMap(p.headers);assert.equal(m.docNo,-1);
 assert.throws(()=>api.mapRows(p,m),/Map Document number/);m.docNo=0;
 let rows=api.mapRows(p,m);assert.match(rows[0].error,/Invalid/);assert.equal(rows[1].record.status,"Approved");assert.equal(rows[1].error,"");
 m.owner=0;assert.throws(()=>api.mapRows(p,m),/only map/);
 assert.equal(api.date("29-02-2024"),"2024-02-29");assert.equal(api.date("29-02-2025"),null);
});
test("size and spreadsheet ambiguity are rejected, not silently truncated",async()=>{
 assert.throws(()=>api.prepare([["Doc"],...Array.from({length:501},()=>["A"])],1),/500/);
 assert.equal(api.autoMap(["Document Number","No Surat"]).docNo,-1);
 await assert.rejects(api.read({name:"bad.xls",size:12},null),/xlsx/);
 await assert.rejects(api.read({name:"huge.xlsx",size:9*1024*1024},null),/8 MB/);
 const file={name:"data.csv",size:60,text:async()=> "No,Title,Registered\n001,Test,2026-12-29"};
 const w=await api.read(file);assert.deepEqual(w.names,["CSV"]);assert.equal(w.rows("CSV")[1][0],"001");
});

test("legacy DCC CSV uses a dash for empty optional dates",()=>{
 const p=api.prepare(api.csv("No,Title,Registered,Due\nABC,Old record,29-12-2026,—"),1);
 const [r]=api.mapRows(p,api.autoMap(p.headers));assert.equal(r.error,"");assert.equal(r.record.due,"");
});
