'use client';

import { useEffect, useState, useRef } from 'react';

const API = '/api/travel-allowances';
const COMPANIES = ['SUDHA CORE CHEMICAL PRIVATE LTD., GWALIOR', 'SUDHA CHEMICAL COMPANY, GWALIOR'];
const blank = () => ({fromPlace:'',fromDate:'',toPlace:'',toDate:'',purpose:'',kms:'',modeOfTravel:'',transport:'',food:'',accommodation:'',others:''});
const initial = () => ({companyName:COMPANIES[0],empId:'',empName:'',designation:'',department:'',cashAdvance:'',items:Array.from({length:7},blank)});
const expenses = ['transport','food','accommodation','others'];
const paise = v => {const s=String(v??''); if(!/^\d{1,13}(\.\d{1,2})?$/.test(s)) return 0n; const [a,b='']=s.split('.');return BigInt(a)*100n+BigInt(b.padEnd(2,'0'));};
const rowTotal = r => expenses.reduce((n,k)=>n+paise(r[k]),0n);
const used = r => Object.entries(r).some(([k,v])=>['kms',...expenses].includes(k)?Number(v)!==0&&v!=='':String(v??'').trim()!=='');
const money = n => {const sign=n<0n?'-':'';const a=n<0n?-n:n;return `${sign}₹${(a/100n).toLocaleString('en-IN')}.${String(a%100n).padStart(2,'0')}`;};
const small=['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
const tens=['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
function words(n){if(n<20n)return small[Number(n)];if(n<100n)return tens[Number(n/10n)]+(n%10n?' '+words(n%10n):'');for(const [base,label] of [[10000000n,'Crore'],[100000n,'Lakh'],[1000n,'Thousand'],[100n,'Hundred']])if(n>=base)return words(n/base)+' '+label+(n%base?' '+words(n%base):'');return '';}
function amountWords(n){const a=n<0n?-n:n;return (n<0n?'Minus ':'')+'Rupees '+words(a/100n)+(a%100n?' and '+words(a%100n)+' Paise':'')+' Only';}
async function request(url,options={}){const res=await fetch(url,{cache:'no-store',...options});const body=await res.json().catch(()=>null);if(!res.ok||!body?.success)throw new Error(body?.error||`Request failed (${res.status})`);return body.data;}
const input='w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900 outline-none focus:border-blue-600 disabled:bg-slate-100';
const btn='rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50';
const primary='rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const columns=[['fromPlace','text',200],['fromDate','date'],['toPlace','text',200],['toDate','date'],['purpose','text',2000],['kms','number'],['modeOfTravel','text',100],...expenses.map(k=>[k,'number'])];
function fromBill(b){const items=b.items.map(r=>({fromPlace:r.from_place??'',fromDate:r.from_date??'',toPlace:r.to_place??'',toDate:r.to_date??'',purpose:r.purpose??'',kms:String(r.kms??''),modeOfTravel:r.mode_of_travel??'',transport:String(r.transport??''),food:String(r.food??''),accommodation:String(r.accommodation??''),others:String(r.others??'')}));return {companyName:b.company_name,empId:b.emp_id,empName:b.emp_name,designation:b.designation??'',department:b.department??'',cashAdvance:String(b.cash_advance??''),items:[...items,...Array.from({length:Math.max(0,7-items.length)},blank)]};}
function prepareBill(form){
 const rows=form.items.filter(used);
 if(!form.empName.trim()||!form.empId.trim()||!rows.length)throw new Error('Enter employee details and at least one journey');
 for(const [i,r] of rows.entries()){
  if(!r.fromPlace.trim()||!r.toPlace.trim()||!r.fromDate||!r.toDate||r.toDate<r.fromDate)throw new Error(`Journey ${i+1}: enter valid places and dates`);
  for(const k of ['kms',...expenses])if(r[k]!==''&&!/^\d{1,13}(\.\d{1,2})?$/.test(r[k]))throw new Error(`Journey ${i+1}: invalid ${k}`);
 }
 if(form.cashAdvance!==''&&!/^\d{1,13}(\.\d{1,2})?$/.test(form.cashAdvance))throw new Error('Invalid cash advance');
 return rows;
}
function billHtml(form){
 const rows=prepareBill(form);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const date=v=>esc(v.split('-').reverse().join('/'));
 const total=rows.reduce((n,r)=>n+rowTotal(r),0n),advance=paise(form.cashAdvance),net=total-advance;
 const body=Array.from({length:Math.max(7,rows.length)},(_,i)=>{const r=rows[i];return `<tr><td>${i+1}</td>${r?`<td>${esc(r.fromPlace)}</td><td>${date(r.fromDate)}</td><td>${esc(r.toPlace)}</td><td>${date(r.toDate)}</td><td>${esc(r.purpose)}</td><td>${esc(r.kms)}</td><td>${esc(r.modeOfTravel)}</td>${expenses.map(k=>`<td class="money">${money(paise(r[k]))}</td>`).join('')}<td class="money">${money(rowTotal(r))}</td>`:`<td></td>`.repeat(7)+`<td class="money">₹0.00</td>`.repeat(5)}</tr>`;}).join('');
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Travelling Allowance Bill</title><style>
 @page{size:A4 landscape;margin:10mm}*{box-sizing:border-box}body{font:10px Arial,sans-serif;color:#111;margin:0}h1,h2{text-align:center;margin:0 0 5px}h1{font-size:16px}h2{font-size:13px}table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:1px solid #777;padding:5px 3px;overflow-wrap:anywhere;vertical-align:middle}th{text-align:center;font-size:9px}td{text-align:center}tbody td{height:25px}.money{text-align:right;font-variant-numeric:tabular-nums}.employee td{text-align:left;width:25%}.summary td{text-align:left}.summary td:last-child{text-align:right;width:16%}.sign td{height:52px;vertical-align:bottom;width:33.33%}.end{break-inside:avoid}.journeys tr{break-inside:avoid}thead{display:table-header-group}.toolbar{padding:12px;text-align:right}.toolbar button{padding:8px 15px}@media print{.toolbar{display:none}}@media screen{body{padding:15px}}
 </style></head><body><div class="toolbar"><button onclick="window.print()">Print / Save as PDF</button></div><h1>Travelling Allowances Bill for Tour</h1><h2>${esc(form.companyName)}</h2><table class="employee"><tr>${[['Employee Name',form.empName],['Employee ID',form.empId],['Designation',form.designation],['Department',form.department]].map(([k,v])=>`<td>${k}: ${esc(v)}</td>`).join('')}</tr></table><table class="journeys"><colgroup>${[3,8,8,8,8,10,4,9,8,7,10,8,9].map(w=>`<col style="width:${w}%">`).join('')}</colgroup><thead><tr><th rowspan="2">S No</th><th colspan="2">From</th><th colspan="2">To</th><th rowspan="2">Purpose</th><th rowspan="2">Kms</th><th rowspan="2">Mode of Travel</th><th colspan="4">Expenses</th><th rowspan="2">Total</th></tr><tr>${['Place','Date','Place','Date','Transport','Food','Accommodation','(Others)'].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table><div class="end"><table class="summary"><tr><td><b>Total Charges</b></td><td>${money(total)}</td></tr><tr><td><b>Cash Advance</b></td><td>${money(advance)}</td></tr><tr><td><b>TOTAL REIMBURSEMENT AMOUNT</b></td><td><b>${money(net)}</b></td></tr><tr><td colspan="2">Amount in Words: ${esc(amountWords(net))}</td></tr></table><table class="sign"><tr><td>Employee Signature</td><td>Verified By</td><td>Approved By</td></tr></table></div></body></html>`;
}

function printBill(form){
 const html=billHtml(form);
 const win=window.open('','_blank','width=1100,height=800');
 if(!win)throw new Error('Allow pop-ups to print the bill');
 win.opener=null;
 win.document.open();
 win.document.write(html);
 win.document.close();
}

async function downloadBill(form){
 const html=billHtml(form);
 const parsed=new DOMParser().parseFromString(html,'text/html');
 parsed.querySelector('.toolbar')?.remove();
 const frame=document.createElement('iframe');
 frame.setAttribute('aria-hidden','true');
 frame.style.cssText='position:fixed;left:-12000px;top:0;width:1046px;height:720px;border:0;pointer-events:none';
 document.body.appendChild(frame);
 try{
  const doc=frame.contentDocument;
  doc.open();doc.write(parsed.documentElement.outerHTML);doc.close();
  doc.body.style.padding='0';
  doc.body.style.width='1046px';
  // Measure content, not the iframe viewport (quirks-mode body can fill it).
  const content=doc.createElement('div');
  content.style.cssText='display:flow-root;width:1046px;background:white';
  while(doc.body.firstChild)content.appendChild(doc.body.firstChild);
  doc.body.appendChild(content);
  const contentHeight=()=>Math.ceil(content.getBoundingClientRect().height);
  if(doc.fonts)await doc.fonts.ready;
  const filename='TA-Bill-'+(form.empName.replace(/[^a-zA-Z0-9_-]+/g,'-').slice(0,80)||'Employee')+'.pdf';
  // Capture the isolated print layout, without application styles or controls.
  const {default:html2canvas}=await import('html2canvas');
  const {jsPDF}=await import('jspdf');
  const table=doc.querySelector('.journeys');
  const originalRows=Array.from(table.tBodies[0].rows).map(r=>r.cloneNode(true));
  const end=doc.querySelector('.end');
  const pdf=new jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
  // Fit whole rows onto each page, repeating the table header.
  const maxHeight=Math.floor(1046*190/277);
  let offset=0,page=0;
  while(offset<originalRows.length){
   table.tBodies[0].replaceChildren();end.style.display='none';
   let count=0;
   while(offset+count<originalRows.length){
    const row=originalRows[offset+count].cloneNode(true);table.tBodies[0].appendChild(row);
    const last=offset+count+1===originalRows.length;
    end.style.display=last?'':'none';
    if(contentHeight()>maxHeight&&count>0){row.remove();end.style.display='none';break;}
    count++;
    if(contentHeight()>maxHeight)break;
   }
   const canvas=await html2canvas(content,{scale:2,backgroundColor:'#ffffff',windowWidth:1046,width:1046,height:contentHeight()});
   if(page++)pdf.addPage();
   const height=canvas.height/canvas.width*277;
   const ratio=Math.min(1,190/height);
   pdf.addImage(canvas.toDataURL('image/png'),'PNG',(297-277*ratio)/2,10,277*ratio,height*ratio,undefined,'FAST');
   offset+=count;
  }
  pdf.save(filename);
 }finally{frame.remove();}
}

export default function TravelAllowancePage(){
 const [form,setForm]=useState(initial),[employees,setEmployees]=useState([]),[bills,setBills]=useState([]),[editing,setEditing]=useState(null),[tab,setTab]=useState('form'),[search,setSearch]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const lock=useRef(false);
 async function refresh(){setBills(await request(API));}
 useEffect(()=>{let active=true;Promise.all([request(API),request(API+'/employees')]).then(([b,e])=>{if(active){setBills(b);setEmployees(e);}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[]);
 const total=form.items.reduce((n,r)=>n+rowTotal(r),0n),net=total-paise(form.cashAdvance);
 const field=(k,v)=>setForm(f=>({...f,[k]:v}));
 function changeRow(i,k,v){setForm(f=>({...f,items:f.items.map((r,j)=>j===i?{...r,[k]:v}:r)}));}
 function selectEmployee(id){const e=employees.find(x=>x.emp_id===id);setForm(f=>({...f,empId:id,empName:e?.emp_name??'',designation:e?.designation??'',department:e?.department??''}));}
 function reset(){setForm(initial());setEditing(null);setError('');setNotice('');setTab('form');}
 async function action(work){if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');try{await work();}catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}}
 async function save(e){e.preventDefault();await action(async()=>{const items=form.items.filter(used);if(!form.empId.trim()||!form.empName.trim())throw new Error('Enter Employee Name and Employee ID');if(!items.length)throw new Error('Enter at least one journey');for(const [i,r] of items.entries()){if(!r.fromPlace.trim()||!r.toPlace.trim()||!r.fromDate||!r.toDate||r.toDate<r.fromDate)throw new Error(`Journey ${i+1}: enter valid places and dates`);for(const k of ['kms',...expenses])if(r[k]!==''&&!/^\d{1,13}(\.\d{1,2})?$/.test(r[k]))throw new Error(`Journey ${i+1}: invalid ${k}`);}if(form.cashAdvance!==''&&!/^\d{1,13}(\.\d{1,2})?$/.test(form.cashAdvance))throw new Error('Invalid cash advance');const b=await request(API+(editing?`?id=${editing}`:''),{method:editing?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...form,items})});setEditing(b.id);setForm(fromBill(b));setNotice('Bill saved successfully');await refresh();});}
 function openBill(id){action(async()=>{const b=await request(API+`?id=${id}`);setForm(fromBill(b));setEditing(b.id);setTab('form');});}
 function removeBill(id){if(!window.confirm('Delete this travelling allowance bill permanently?'))return;action(async()=>{await request(API+`?id=${id}`,{method:'DELETE'});if(editing===id)reset();setNotice('Bill deleted successfully');await refresh();});}
 return <main className="min-h-screen w-full min-w-0 max-w-full bg-slate-50 p-2 text-slate-900 sm:p-4 lg:p-6">
 <div className="mx-auto w-full min-w-0 max-w-[1800px] space-y-4">
 <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-bold md:text-2xl">Travelling Allowance</h1><div className="flex gap-2"><button className={tab==='form'?primary:btn} disabled={busy} onClick={()=>setTab('form')}>TA Bill</button><button className={tab==='history'?primary:btn} disabled={busy} onClick={()=>setTab('history')}>Bill History</button></div></div>
 {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">{error}</p>}{notice&&<p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-green-800">{notice}</p>}
 {loading?<p>Loading...</p>:tab==='form'?<form onSubmit={save} className="min-w-0 space-y-4"><fieldset disabled={busy} className="min-w-0 space-y-4"><section className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
 <h2 className="text-center text-lg font-bold">Travelling Allowances Bill for Tour</h2><select aria-label="Company Name" className={input+' mx-auto mt-2 block max-w-xl text-center font-semibold'} value={form.companyName} onChange={e=>field('companyName',e.target.value)}>{COMPANIES.map(c=><option key={c}>{c}</option>)}</select>
 <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="min-w-0 text-sm font-medium">Employee Name<input className={input} list="ta-employees" maxLength={150} required placeholder="Select or type employee name" value={form.empName} onChange={e=>{const name=e.target.value;const match=employees.find(x=>`${x.emp_name} (${x.emp_id})`===name);if(match)selectEmployee(match.emp_id);else setForm(f=>({...f,empName:name,empId:'',designation:'',department:''}));}}/><datalist id="ta-employees">{employees.map(e=><option key={e.emp_id} value={`${e.emp_name} (${e.emp_id})`}/>)}</datalist></label>{[['empId','Employee ID'],['designation','Designation'],['department','Department']].map(([k,label])=><label key={k} className="min-w-0 text-sm font-medium">{label}<input className={input} required={k==='empId'} maxLength={k==='empId'?50:150} value={form[k]} onChange={e=>field(k,e.target.value)}/></label>)}</div>
 <div className="mt-5 space-y-3">
 {form.items.map((r,i)=><section key={i} className="min-w-0 rounded-lg border border-slate-300 p-3">
 <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Journey {i+1}</h3><button type="button" aria-label={`Remove journey ${i+1}`} disabled={form.items.length===1} className="rounded border border-red-200 px-3 py-2 text-sm text-red-700 disabled:opacity-30" onClick={()=>setForm(f=>({...f,items:f.items.filter((_,j)=>j!==i)}))}>Remove</button></div>
 <div className="grid gap-3" style={{gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 170px), 1fr))'}}>
 {columns.map(([k,type,max])=><label key={k} className="min-w-0 text-sm font-medium">{{fromPlace:'From Place',fromDate:'From Date',toPlace:'To Place',toDate:'To Date',purpose:'Purpose',kms:'Kms',modeOfTravel:'Mode of Travel',transport:'Transport',food:'Food',accommodation:'Accommodation',others:'Others'}[k]}<input aria-label={`Journey ${i+1} ${k}`} type={type} maxLength={max} min={type==='number'?0:undefined} step={type==='number'?'0.01':undefined} className={input+' mt-1'} value={r[k]} onChange={e=>changeRow(i,k,e.target.value)} placeholder={type==='number'?'0.00':undefined}/></label>)}
 </div><div className="mt-3 flex flex-wrap justify-between gap-2 rounded bg-slate-100 p-3 font-semibold"><span>Total</span><span className="break-all">{money(rowTotal(r))}</span></div></section>)}
 </div>
 <button type="button" className={btn+' mt-3'} disabled={form.items.length>=100} onClick={()=>setForm(f=>({...f,items:[...f.items,blank()]}))}>+ Add Row</button>
 <div className="mt-5 divide-y divide-slate-300 border border-slate-300 text-sm"><div className="flex flex-wrap justify-between gap-2 p-3 font-semibold"><span>Total Charges</span><span>{money(total)}</span></div><label className="flex flex-wrap items-center justify-between gap-3 p-3">Cash Advance<input type="number" min="0" step="0.01" className={input+' max-w-[180px] text-right'} value={form.cashAdvance} onChange={e=>field('cashAdvance',e.target.value)} placeholder="0.00"/></label><div className="flex flex-wrap justify-between gap-2 bg-slate-100 p-3 font-bold"><span>TOTAL REIMBURSEMENT AMOUNT</span><span>{money(net)}</span></div><div className="p-3">Amount in Words: <strong>{amountWords(net)}</strong></div></div>
 <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 border border-slate-300 text-center text-xs sm:text-sm">{['Employee Signature','Verified By','Approved By'].map(s=><div key={s} className="border-b border-slate-300 px-2 pb-3 pt-12 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">{s}</div>)}</div></section>
 <div className="flex flex-wrap justify-end gap-2"><button type="button" className={btn} onClick={reset}>New / Reset</button><button type="button" className={btn} onClick={()=>{setError('');try{printBill(form);}catch(e){setError(e.message);}}}>Print / Save as PDF</button><button type="button" className={btn} onClick={()=>action(()=>downloadBill(form))}>Download PDF</button><button type="submit" className={primary}>{busy?'Please wait...':editing?'Update Bill':'Save Bill'}</button></div></fieldset></form>:<section className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">Saved Travelling Bills</h2><input aria-label="Search bills" className={input+' max-w-xs'} placeholder="Search employee or company" value={search} onChange={e=>setSearch(e.target.value)}/></div><div className="grid gap-3" style={{gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 300px), 1fr))'}}>{bills.filter(b=>`${b.emp_id} ${b.emp_name} ${b.company_name}`.toLowerCase().includes(search.toLowerCase())).map(b=><article key={b.id} className="min-w-0 rounded-lg border border-slate-200 p-4 text-sm"><h3 className="break-words font-bold">{b.emp_name}</h3><p className="break-words text-slate-600">{b.emp_id} · {b.company_name}</p><dl className="my-3 space-y-2">{[['Total Charges',money(paise(b.total_charges))],['Cash Advance',money(paise(b.cash_advance))],['Reimbursement',money(paise(b.total_charges)-paise(b.cash_advance))]].map(([label,value])=><div key={label} className="flex flex-wrap justify-between gap-2"><dt>{label}</dt><dd className="break-all font-semibold">{value}</dd></div>)}</dl><div className="flex flex-wrap gap-2"><button disabled={busy} className={btn} onClick={()=>openBill(b.id)}>View / Edit</button><button disabled={busy} className={btn} onClick={()=>action(async()=>downloadBill(fromBill(await request(API+`?id=${b.id}`))))}>Download PDF</button><button disabled={busy} className="rounded border border-red-200 px-3 py-2 text-red-700 disabled:opacity-50" onClick={()=>removeBill(b.id)}>Delete</button></div></article>)}{!bills.filter(b=>`${b.emp_id} ${b.emp_name} ${b.company_name}`.toLowerCase().includes(search.toLowerCase())).length&&<p className="p-5 text-center text-slate-500">No bills found.</p>}</div></section>}
 </div></main>;
}
