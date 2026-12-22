/* DCC Improvement Report -> genuine .docx Word document.
 * Creates the document from CURRENT saved record data, never a stale cached copy.
 * The DOCX package is generated locally in the browser (nothing is sent to an export API).
 * JSZip must be loaded before this script.
 */
(()=>{"use strict";
const escapeXml=value=>String(value??"").replace(/[<>&"']/g,ch=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"}[ch]));
const tidy=s=>String(s??"").trim();
const dispDate=s=>s?String(s).slice(0,10).split("-").reverse().join("-"):"(Related Date)";
const wtext=(value,bold=false)=>'<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="20"/>'+(bold?"<w:b/>":"")+'</w:rPr><w:t xml:space="preserve">'+escapeXml(value)+'</w:t></w:r>';
const para=(body,opts={})=>{
 const before=opts.before??0,after=opts.after??0,indent=opts.indent??0;
 return'<w:p><w:pPr><w:spacing w:before="'+before+'" w:after="'+after+'" w:line="265" w:lineRule="auto"/><w:ind w:left="'+indent+'"/></w:pPr>'+body+'</w:p>';
};
const plain=(text,opts={})=>{
 const value=tidy(text)||opts.placeholder||"(Description)";
 const lines=value.replace(/\r\n/g,"\n").replace(/\r/g,"\n").split("\n");
 return lines.map((line,i)=>para(wtext(line||" "),{...opts,before:i?0:opts.before??0,after:i===lines.length-1?opts.after??260:0})).join("");
};
const labelRow=(label,value)=>{
 const cell=(contents,width)=>'<w:tc><w:tcPr><w:tcW w:w="'+width+'" w:type="dxa"/></w:tcPr>'+para(contents)+'</w:tc>';
 return'<w:tr>'+cell(wtext(label,true),1050)+cell(wtext(":"),180)+cell(wtext(value,true),7890)+'</w:tr>';
};
function renderXml(record){
 const category=tidy(record.category)||"Quality / Efficiency / QHSE / Service (Security / CSR)";
 const title=tidy(record.title||record.subject)||"(Improvement Title)";
 const team=tidy(record.team)||"(Related Dept.)";
 const rows=[["Subject",title],["Date",dispDate(record.date)],["Team",team],["Category",category]]
   .map(([label,value])=>labelRow(label,value)).join("");
 const lines=[
 para(wtext("I.     PROJECT SUMMARY",true),{before:250,after:190,indent:0}),
 plain(record.projectSummary,{indent:440,after:340,placeholder:"(Description)"}),
 para(wtext("II.    BENEFIT AND RISK ANALYSIS",true),{before:60,after:190}),
 plain(record.benefitRisk,{indent:440,after:300,placeholder:"(Description)"}),
 para(wtext("III.   IMPROVEMENT ACTION",true),{before:80,after:160}),
 para(wtext("a.    BEFORE CONDITION:",true),{indent:440,after:160}),
 plain(record.beforeCondition,{indent:780,after:50,placeholder:"(Description and Documentation)"}),
 record.beforeDocumentation?plain("Documentation: "+record.beforeDocumentation,{indent:780,after:280}):para(wtext(" "),{after:200}),
 para(wtext("b.    AFTER CONDITION:",true),{indent:440,after:160}),
 plain(record.afterCondition,{indent:780,after:50,placeholder:"(Description and Documentation)"}),
 record.afterDocumentation?plain("Documentation: "+record.afterDocumentation,{indent:780,after:240}):""
 ].join("");
 return'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
 '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'+
 '<w:body><w:tbl><w:tblPr><w:tblW w:w="9120" w:type="dxa"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders></w:tblPr>'+
 '<w:tblGrid><w:gridCol w:w="1050"/><w:gridCol w:w="180"/><w:gridCol w:w="7890"/></w:tblGrid>'+rows+'</w:tbl>'+
 para(wtext(" "),{after:75})+lines+
 '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1080" w:bottom="1080" w:left="1080" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr>'+
 '</w:body></w:document>';
}
const contentTypes='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>';
const mainRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
const styles='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="20"/></w:rPr></w:style></w:styles>';
const safeName=s=>String(s||"Improvement").normalize("NFKD").replace(/[^\w.-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60)||"Improvement";
async function build(record){
 if(!window.JSZip)throw Error("Word export library unavailable. Check your network and reload.");
 const zip=new JSZip();
 zip.file("[Content_Types].xml",contentTypes);
 zip.file("_rels/.rels",mainRels);
 zip.file("word/document.xml",renderXml(record));
 zip.file("word/styles.xml",styles);
 return await zip.generateAsync({type:"blob",compression:"DEFLATE",compressionOptions:{level:6}});
}
async function exportReport(record){
 if(!record)throw Error("Improvement Report not found.");
 const blob=await build(record),url=URL.createObjectURL(blob),a=document.createElement("a");
 const version=record._meta?.version?"-v"+record._meta.version:"";
 a.href=url;a.download="Improvement-"+safeName(record.title||record.subject)+version+".docx";
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
 return a.download;
}
window.DCCWord={exportReport,build,renderXml};
})();