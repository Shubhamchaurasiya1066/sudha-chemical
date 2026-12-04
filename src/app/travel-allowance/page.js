'use client';

import { useEffect, useRef, useState } from 'react';

const API = '/api/travel-allowances';
const COMPANIES = ['SUDHA CORE CHEMICAL PRIVATE LTD., GWALIOR', 'SUDHA CHEMICAL COMPANY, GWALIOR'];
const AMOUNTS = ['fare', 'localConveyance', 'lodging', 'food', 'phone', 'misc'];
const HEADINGS = [
  ['particulars', 'Particulars', 'text'],
  ['fare', 'Fare', 'number'], ['localConveyance', 'Local Conveyance', 'number'],
  ['lodging', 'Lodging', 'number'], ['food', 'Food', 'number'], ['phone', 'Phone', 'number'],
  ['misc', 'Misc.', 'number'],
];
const blank = () => ({ date: '', time: '', particulars: '', fare: '', localConveyance: '', lodging: '', food: '', phone: '', misc: '' });
const initial = () => ({ companyName: COMPANIES[0], empId: '', empName: '', designation: '', remarks: '', items: Array.from({ length: 12 }, blank) });
const paise = value => {
  const text = String(value ?? '');
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(text)) return 0n;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
};
const rowTotal = row => AMOUNTS.reduce((sum, key) => sum + paise(row[key]), 0n);
const used = row => Object.entries(row).some(([key, value]) => AMOUNTS.includes(key) ? paise(value) !== 0n : String(value ?? '').trim() !== '');
const money = value => {
  const sign = value < 0n ? '-' : '';
  const amount = value < 0n ? -value : value;
  return `${sign}₹${(amount / 100n).toLocaleString('en-IN')}.${String(amount % 100n).padStart(2, '0')}`;
};
const displayAmount = value => paise(value) === 0n && String(value ?? '') === '' ? '' : (Number(paise(value)) / 100).toFixed(2);
async function request(url, options = {}) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new Error(body?.error || `Request failed (${response.status})`);
  return body.data;
}

function fromBill(bill) {
  const rows = bill.items.map(row => {
    const migrated = Boolean(row.entry_date);
    return {
      date: migrated ? row.entry_date : (row.from_date ?? ''),
      time: migrated ? (row.entry_time ?? '') : '',
      particulars: migrated ? (row.particulars ?? '')
        : [row.from_place && `${row.from_place} to ${row.to_place}`, row.purpose].filter(Boolean).join(' — '),
      fare: String(migrated ? row.fare : (row.transport ?? '')),
      localConveyance: String(migrated ? row.local_conveyance : ''),
      lodging: String(migrated ? row.lodging : (row.accommodation ?? '')),
      food: String(row.food ?? ''),
      phone: String(migrated ? row.phone : ''),
      misc: String(migrated ? row.misc : (row.others ?? '')),
    };
  });
  return {
    companyName: bill.company_name,
    empId: bill.emp_id,
    empName: bill.emp_name,
    designation: bill.designation ?? '',
    remarks: bill.remarks ?? bill.department ?? '',
    items: [...rows, ...Array.from({ length: Math.max(0, 12 - rows.length) }, blank)],
  };
}

function validate(form) {
  const rows = form.items.filter(used);
  if (!form.empName.trim() || !form.empId.trim()) throw new Error('Employee Name aur Employee ID enter karein');
  if (!rows.length) throw new Error('Kam se kam ek expense entry enter karein');
  rows.forEach((row, index) => {
    if (!row.date || !row.particulars.trim()) throw new Error(`Row ${index + 1}: Date aur Particulars required hain`);
    AMOUNTS.forEach(key => {
      if (row[key] !== '' && !/^\d{1,13}(\.\d{1,2})?$/.test(row[key])) throw new Error(`Row ${index + 1}: invalid ${key}`);
    });
  });
  return rows;
}

function billHtml(form, serialNumber = 'AUTO') {
  const rows = validate(form);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const formatDate = value => value ? escape(value.split('-').reverse().join('/')) : '';
  const total = rows.reduce((sum, row) => sum + rowTotal(row), 0n);
  const body = Array.from({ length: Math.max(12, rows.length) }, (_, index) => {
    const row = rows[index];
    if (!row) return `<tr>${'<td></td>'.repeat(9)}</tr>`;
    return `<tr><td>${formatDate(row.date)}${row.time ? `<br>${escape(row.time)}` : ''}</td><td class="particulars">${escape(row.particulars)}</td>${AMOUNTS.map(key => `<td class="amount">${escape(displayAmount(row[key]))}</td>`).join('')}<td class="amount"><b>${escape(displayAmount(String(Number(rowTotal(row)) / 100)))}</b></td></tr>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T.A./D.A. Bill</title><style>
  @page{size:A4 landscape;margin:8mm}*{box-sizing:border-box}body{margin:0;color:#111;font-family:Arial,sans-serif;font-size:11px}.toolbar{text-align:right;margin-bottom:8px}.toolbar button{padding:8px 14px}.sheet{border:1.5px solid #222}.brand{text-align:center;border-bottom:1px solid #222;padding:5px}.brand h1{font-size:20px;letter-spacing:4px;margin:0}.brand h2{font-size:17px;letter-spacing:2px;margin:2px 0 0}.employee{display:grid;grid-template-columns:1fr 280px;border-bottom:1px solid #222;font-weight:bold}.employee div{min-height:38px;padding:12px}.employee div+div{border-left:1px solid #222;text-align:center}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border-right:1px solid #222;border-bottom:1px solid #222;padding:4px;vertical-align:middle}th:last-child,td:last-child{border-right:0}th{text-align:center;text-transform:uppercase;font-size:9px;height:42px}tbody td{height:29px;text-align:center}.particulars{text-align:left}.amount{text-align:right;font-variant-numeric:tabular-nums}.remarks{display:grid;grid-template-columns:1fr 210px;min-height:82px}.remarks>div{padding:10px;font-weight:bold}.grand{border-left:1px solid #222}.grand div{display:grid;grid-template-columns:1fr 110px;align-items:center;height:42px;border-bottom:1px solid #222}.grand span{padding:8px}.grand strong{height:100%;border-left:1px solid #222;padding:13px 8px;text-align:right}.signatures{display:grid;grid-template-columns:repeat(4,1fr);height:78px;border-top:1px solid #222}.signatures div{align-self:end;padding:10px 14px;font-weight:bold}.signatures div:last-child{text-align:right}@media print{.toolbar{display:none}}@media screen{body{padding:14px;background:#eee}.sheet{max-width:1120px;margin:auto;background:white}}
  </style></head><body><div class="toolbar"><button onclick="window.print()">Print / Save as PDF</button></div><div class="sheet"><div class="brand"><h1>${escape(form.companyName)}</h1><h2>T.A./D.A. BILL</h2></div><div class="employee"><div>EMPLOYEE NAME : ${escape(form.empName)}${form.empId ? ` &nbsp; (${escape(form.empId)})` : ''}</div><div>SR. NO. : ${escape(serialNumber)}</div></div><table><colgroup><col style="width:11%"><col style="width:28%"><col style="width:8%"><col style="width:10%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:11%"></colgroup><thead><tr><th>Date &amp;<br>Time</th><th>Particulars</th><th>Fare</th><th>Local<br>Conveyance</th><th>Lodging</th><th>Food</th><th>Phone</th><th>Misc.</th><th>Total</th></tr></thead><tbody>${body}</tbody></table><div class="remarks"><div>REMARKS :-<br><br><span style="font-weight:normal">${escape(form.remarks)}</span></div><div class="grand"><div><span>G. TOTAL</span><strong>${money(total)}</strong></div></div></div><div class="signatures"><div>CHECKED BY</div><div>APPROVED BY</div><div>PAYED</div><div>SIGNATURE &amp; DATE</div></div></div></body></html>`;
}

function printBill(form, serialNumber) {
  const win = window.open('', '_blank', 'width=1200,height=850');
  if (!win) throw new Error('Bill print karne ke liye pop-ups allow karein');
  win.opener = null;
  win.document.open(); win.document.write(billHtml(form, serialNumber)); win.document.close();
}

async function downloadBill(form, serialNumber) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-12000px;top:0;width:1120px;height:800px;border:0';
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    doc.open(); doc.write(billHtml(form, serialNumber)); doc.close();
    doc.querySelector('.toolbar')?.remove();
    doc.body.style.cssText = 'padding:0;background:white;width:1120px';
    if (doc.fonts) await doc.fonts.ready;
    const { default: html2canvas } = await import('html2canvas');
    const { jsPDF } = await import('jspdf');
    const sheet = doc.querySelector('.sheet');
    const canvas = await html2canvas(sheet, { scale: 2, backgroundColor: '#ffffff', width: 1120, windowWidth: 1120 });
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const naturalHeight = canvas.height / canvas.width * 277;
    const scale = Math.min(1, 190 / naturalHeight);
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', (297 - 277 * scale) / 2, 10, 277 * scale, naturalHeight * scale, undefined, 'FAST');
    pdf.save(`TA-DA-Bill-${(form.empName.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 80) || 'Employee')}.pdf`);
  } finally { frame.remove(); }
}

const control = 'w-full min-w-0 border-0 bg-transparent px-2 py-2 text-sm text-slate-950 outline-none focus:bg-blue-50';
const button = 'rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50';
const primary = 'rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';

export default function TravelAllowancePage() {
  const [form, setForm] = useState(initial), [employees, setEmployees] = useState([]), [bills, setBills] = useState([]);
  const [editing, setEditing] = useState(null), [tab, setTab] = useState('form'), [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const lock = useRef(false);
  useEffect(() => { let active = true; Promise.all([request(API), request(`${API}/employees`)]).then(([saved, staff]) => { if (active) { setBills(saved); setEmployees(staff); } }).catch(err => active && setError(err.message)).finally(() => active && setLoading(false)); return () => { active = false; }; }, []);
  const total = form.items.reduce((sum, row) => sum + rowTotal(row), 0n);
  const field = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const changeRow = (index, key, value) => setForm(current => ({ ...current, items: current.items.map((row, i) => i === index ? { ...row, [key]: value } : row) }));
  const refresh = async () => setBills(await request(API));
  const reset = () => { setForm(initial()); setEditing(null); setError(''); setNotice(''); setTab('form'); };
  async function action(work) { if (lock.current) return; lock.current = true; setBusy(true); setError(''); setNotice(''); try { await work(); } catch (err) { setError(err.message); } finally { lock.current = false; setBusy(false); } }
  function selectEmployee(value) {
    const employee = employees.find(item => `${item.emp_name} (${item.emp_id})` === value);
    if (employee) setForm(current => ({ ...current, empName: employee.emp_name, empId: employee.emp_id, designation: employee.designation ?? '' }));
    else setForm(current => ({ ...current, empName: value, empId: '', designation: '' }));
  }
  async function save(event) {
    event.preventDefault();
    await action(async () => {
      const items = validate(form);
      const saved = await request(API + (editing ? `?id=${editing}` : ''), { method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, items }) });
      setEditing(saved.id); setForm(fromBill(saved)); setNotice('T.A./D.A. bill successfully save ho gaya'); await refresh();
    });
  }
  const openBill = id => action(async () => { const bill = await request(`${API}?id=${id}`); setForm(fromBill(bill)); setEditing(bill.id); setTab('form'); });
  const removeBill = id => { if (!window.confirm('Kya aap is bill ko permanently delete karna chahte hain?')) return; action(async () => { await request(`${API}?id=${id}`, { method: 'DELETE' }); if (editing === id) reset(); setNotice('Bill delete ho gaya'); await refresh(); }); };
  const serial = editing ? String(editing).padStart(4, '0') : 'AUTO';
  const filtered = bills.filter(bill => `${bill.emp_id} ${bill.emp_name} ${bill.company_name}`.toLowerCase().includes(search.toLowerCase()));

  return <main className="min-h-screen bg-slate-100 p-2 text-slate-950 sm:p-4 lg:p-6"><div className="mx-auto max-w-[1500px] space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-bold md:text-2xl">Travel Allowance</h1><div className="flex gap-2"><button className={tab === 'form' ? primary : button} onClick={() => setTab('form')}>T.A./D.A. Bill</button><button className={tab === 'history' ? primary : button} onClick={() => setTab('history')}>Bill History</button></div></div>
    {error && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-3 text-green-800">{notice}</p>}
    {loading ? <p>Loading...</p> : tab === 'form' ? <form onSubmit={save}><fieldset disabled={busy} className="space-y-4"><section className="overflow-hidden border-2 border-slate-800 bg-white shadow-md">
      <div className="border-b border-slate-800 p-2 text-center"><select aria-label="Company Name" value={form.companyName} onChange={event => field('companyName', event.target.value)} className="mx-auto block max-w-4xl border-0 bg-transparent text-center text-lg font-extrabold uppercase tracking-[0.14em] outline-none sm:text-2xl">{COMPANIES.map(company => <option key={company}>{company}</option>)}</select><h2 className="mt-1 text-xl font-extrabold tracking-[0.16em]">T.A./D.A. BILL</h2></div>
      <div className="grid border-b border-slate-800 md:grid-cols-[1fr_280px]"><div className="flex min-h-14 flex-wrap items-center gap-2 p-3 text-sm font-bold"><label className="flex min-w-[260px] flex-1 items-center gap-2">EMPLOYEE NAME : <input list="ta-employees" required value={form.empName} onChange={event => selectEmployee(event.target.value)} className="min-w-0 flex-1 border-0 border-b border-dashed border-slate-500 bg-transparent px-2 py-1 outline-none" placeholder="Select or type name"/></label><label className="flex items-center gap-2">ID : <input required value={form.empId} onChange={event => field('empId', event.target.value)} className="w-28 border-0 border-b border-dashed border-slate-500 bg-transparent px-2 py-1 outline-none"/></label><datalist id="ta-employees">{employees.map(employee => <option key={employee.emp_id} value={`${employee.emp_name} (${employee.emp_id})`}/>)}</datalist></div><div className="flex min-h-14 items-center border-t border-slate-800 p-3 text-sm font-bold md:border-l md:border-t-0">SR. NO. : <span className="ml-3 text-lg text-red-700">{serial}</span></div></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[1050px] table-fixed border-collapse"><colgroup><col className="w-[11%]"/><col className="w-[28%]"/><col className="w-[8%]"/><col className="w-[10%]"/><col className="w-[8%]"/><col className="w-[8%]"/><col className="w-[8%]"/><col className="w-[8%]"/><col className="w-[11%]"/></colgroup><thead><tr className="h-14 uppercase"><th className="border-b border-r border-slate-800 px-2 text-xs">Date &amp; Time</th>{HEADINGS.map(([key, label]) => <th key={key} className="border-b border-r border-slate-800 px-2 text-xs">{label}</th>)}<th className="border-b border-slate-800 px-2 text-xs">Total</th></tr></thead><tbody>{form.items.map((row, index) => <tr key={index} className="h-11"><td className="border-b border-r border-slate-700 p-0"><div className="grid grid-cols-[1fr_84px]"><input aria-label={`Row ${index + 1} Date`} type="date" value={row.date} onChange={event => changeRow(index, 'date', event.target.value)} className={control}/><input aria-label={`Row ${index + 1} Time`} type="time" value={row.time} onChange={event => changeRow(index, 'time', event.target.value)} className={`${control} border-l border-slate-300`}/></div></td>{HEADINGS.map(([key, label, type]) => <td key={key} className="border-b border-r border-slate-700 p-0"><input aria-label={`Row ${index + 1} ${label}`} type={type} min={type === 'number' ? 0 : undefined} step={type === 'number' ? '0.01' : undefined} maxLength={type === 'text' ? 200 : undefined} value={row[key]} onChange={event => changeRow(index, key, event.target.value)} className={`${control} ${type === 'number' ? 'text-right' : ''}`} placeholder={type === 'number' ? '0.00' : ''}/></td>)}<td className="border-b border-slate-700 px-2 text-right text-sm font-semibold">{rowTotal(row) ? money(rowTotal(row)) : ''}</td></tr>)}</tbody></table></div>
      <button type="button" className="m-3 rounded border border-slate-400 px-3 py-2 text-sm font-semibold" onClick={() => setForm(current => ({ ...current, items: [...current.items, blank()] }))}>+ Add Row</button>
      <div className="grid min-h-24 border-t border-slate-800 md:grid-cols-[1fr_310px]"><label className="p-3 text-sm font-bold">REMARKS :-<textarea value={form.remarks} maxLength={150} onChange={event => field('remarks', event.target.value)} className="mt-2 min-h-16 w-full resize-y border-0 bg-transparent p-2 font-normal outline-none" placeholder="Remarks likhein..."/></label><div className="border-t border-slate-800 md:border-l md:border-t-0"><div className="grid h-12 grid-cols-[1fr_150px] items-center border-b border-slate-800 font-bold"><span className="px-4">G. TOTAL</span><strong className="flex h-full items-center justify-end border-l border-slate-800 px-3">{money(total)}</strong></div></div></div>
      <div className="grid min-h-24 grid-cols-2 border-t border-slate-800 text-xs font-bold sm:grid-cols-4">{['CHECKED BY', 'APPROVED BY', 'PAYED', 'SIGNATURE & DATE'].map(label => <div key={label} className="self-end p-4 last:text-right">{label}</div>)}</div>
    </section><div className="flex flex-wrap justify-end gap-2"><button type="button" className={button} onClick={reset}>New / Reset</button><button type="button" className={button} onClick={() => { setError(''); try { printBill(form, serial); } catch (err) { setError(err.message); } }}>Print / Save as PDF</button><button type="button" className={button} onClick={() => action(() => downloadBill(form, serial))}>Download PDF</button><button type="submit" className={primary}>{busy ? 'Please wait...' : editing ? 'Update Bill' : 'Save Bill'}</button></div></fieldset></form> :
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">Saved T.A./D.A. Bills</h2><input aria-label="Search bills" className="w-full max-w-xs rounded border border-slate-300 px-3 py-2" placeholder="Search employee or company" value={search} onChange={event => setSearch(event.target.value)}/></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{filtered.map(bill => <article key={bill.id} className="rounded-lg border border-slate-200 p-4 text-sm"><div className="flex items-start justify-between gap-2"><div><h3 className="font-bold">{bill.emp_name}</h3><p className="text-slate-600">{bill.emp_id}</p></div><span className="font-semibold text-red-700">SR. {String(bill.id).padStart(4, '0')}</span></div><p className="mt-2 break-words text-xs text-slate-500">{bill.company_name}</p><div className="my-4 flex justify-between border-y border-slate-200 py-3"><span>G. Total</span><strong>{money(paise(bill.total_charges))}</strong></div><div className="flex flex-wrap gap-2"><button disabled={busy} className={button} onClick={() => openBill(bill.id)}>View / Edit</button><button disabled={busy} className={button} onClick={() => action(async () => downloadBill(fromBill(await request(`${API}?id=${bill.id}`)), String(bill.id).padStart(4, '0')))}>PDF</button><button disabled={busy} className="rounded border border-red-200 px-3 py-2 text-red-700" onClick={() => removeBill(bill.id)}>Delete</button></div></article>)}{!filtered.length && <p className="p-6 text-center text-slate-500">No bills found.</p>}</div></section>}
  </div></main>;
}
