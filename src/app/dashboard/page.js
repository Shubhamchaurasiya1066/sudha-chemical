"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import FinancialChart from "@/components/dashboard/FinancialChart";

const modules = [
  { title: "Supply Management", desc: "Stage 3 supply bills and receipts", href: "/tenders/supply", icon: "🚛", color: "from-emerald-500 to-teal-400" },
  { title: "Awarded Tenders / PO", desc: "Stage 2 contracts & security deposits", href: "/tenders/awarded", icon: "📑", color: "from-blue-500 to-indigo-400" },
  { title: "Tender Management", desc: "Manage tenders, bids & EMD", href: "/tenders", icon: "📋", color: "from-emerald-500 to-teal-400" },
  { title: "Transporters", desc: "Manage transport & vehicles", href: "/transporters", icon: "🚚", color: "from-blue-500 to-cyan-400" },
  { title: "Freight List", desc: "Freight rates & routes", href: "/freight-list", icon: "🏭", color: "from-emerald-500 to-teal-400" },
  { title: "Customers", desc: "Customer directory", href: "/customers", icon: "👥", color: "from-violet-500 to-purple-400" },
  { title: "Purchases", desc: "Company purchase orders", href: "/purchase-orders", icon: "🛒", color: "from-amber-500 to-orange-400" },
  { title: "Sales", desc: "Customer sales orders", href: "/sales-orders", icon: "💰", color: "from-pink-500 to-rose-400" },
  { title: "Company Purchases", desc: "Company-wise purchase analytics", href: "/company-purchases", icon: "🏢", color: "from-cyan-500 to-blue-400" },
  { title: "Company Sales", desc: "Company-wise sales analytics", href: "/company-sales", icon: "🏢", color: "from-teal-500 to-emerald-400" },
  { title: "Dispatch", desc: "Delivery & PDF challans", href: "/dispatch-order", icon: "📦", color: "from-indigo-500 to-blue-400" },
  { title: "Order Book", desc: "Profit/Loss dashboard", href: "/sheet", icon: "📊", color: "from-rose-500 to-red-400" },
  { title: "Inventory", desc: "Live stock & alerts", href: "/inventory", icon: "📦", color: "from-orange-500 to-amber-400" },
  { title: "Employee Profile", desc: "Manage employee details & records", href: "/employee-profile", icon: "👨‍💼", color: "from-sky-500 to-blue-600", adminGroup: true },
  { title: "Salary Slip", desc: "Generate & manage employee salary slips", href: "/salary-slip", icon: "💳", color: "from-emerald-500 to-green-600", adminGroup: true },
  {
  title: "Travelling Allowance",
  desc: "Create and manage employee travelling bills",
  href: "/travel-allowance",
  icon: "✈️",
  color: "from-cyan-500 to-teal-400",
},
  { title: "Users", desc: "Manage staff access", href: "/users", icon: "👥", color: "from-fuchsia-500 to-pink-400", adminGroup: true },
];
const money = v => new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR",maximumFractionDigits:0}).format(Number(v)||0);

export default function Home() {
  const router = useRouter();
  const [currentDate,setCurrentDate] = useState("");
  const [stats,setStats] = useState({purchase:0,sale:0,profit:0});
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [collapsed,setCollapsed] = useState(false);
  const [mobileOpen,setMobileOpen] = useState(false);
  const [refreshKey,setRefreshKey] = useState(0);
  const [supplyUnit,setSupplyUnit]=useState("MT");
  const [supplyRows,setSupplyRows]=useState([]);
  const [supplyLoading,setSupplyLoading]=useState(true);
  const [supplyError,setSupplyError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
// eslint-disable-next-line react-hooks/set-state-in-effect -- This effect intentionally synchronizes state with an external source or route change.
    setSupplyLoading(true);setSupplyError("");
    async function load(){
      try {
        const res=await fetch("/api/tenders/supply/dashboard-summary",{cache:"no-store",signal:controller.signal});
        const result=await res.json();
        if(!res.ok||!result.success||!Array.isArray(result.data))throw new Error(result.message||"Unable to load supply summary.");
        if(!controller.signal.aborted)setSupplyRows(result.data);
      }catch(e){if(!controller.signal.aborted)setSupplyError(e.message);}
      finally{if(!controller.signal.aborted)setSupplyLoading(false);}
    }
    load();return ()=>controller.abort();
  },[refreshKey]);
  const supply=supplyRows.find(r=>r.unit===supplyUnit)||{};
  const supplyProgress=Number(supply.progress||0);
  const supplyNumber=v=>new Intl.NumberFormat("en-IN",{maximumFractionDigits:20}).format(v??0);
  const [tenderStats,setTenderStats] = useState(null);
  const [tenderLoading,setTenderLoading] = useState(true);
  const [tenderError,setTenderError] = useState("");
  useEffect(()=>{
    const controller=new AbortController();
// eslint-disable-next-line react-hooks/set-state-in-effect -- This effect intentionally synchronizes state with an external source or route change.
    setTenderLoading(true);setTenderError("");setTenderStats(null);
    async function load(){
      try {
        const res=await fetch("/api/tenders/dashboard-summary",{cache:"no-store",signal:controller.signal});
        if(!res.ok)throw new Error(res.status===403?"Tender financial summary is restricted to administrators.":"Unable to load tender summary.");
        const result=await res.json();
        if(!result.success||!result.data)throw new Error("Invalid tender summary response.");
        if(!controller.signal.aborted)setTenderStats(result.data);
      }catch(e){if(!controller.signal.aborted)setTenderError(e.message);}
      finally{if(!controller.signal.aborted)setTenderLoading(false);}
    }
    load();return ()=>controller.abort();
  },[refreshKey]);
  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Render the current date after hydration to avoid a server/client time mismatch.
    setCurrentDate(new Intl.DateTimeFormat("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric",timeZone:"Asia/Kolkata"}).format(new Date()));
    async function load(){
      setLoading(true);
      setError("");
      try {
        const res=await fetch("/api/dashboard-summary",{cache:"no-store",signal:controller.signal});
        if(!res.ok) throw new Error(res.status===403?"Financial analytics are restricted for your account.":"Unable to load financial analytics.");
        const data=await res.json();
        setStats({purchase:Number(data.purchase)||0,sale:Number(data.sale)||0,profit:Number(data.profit)||0});
      } catch(e){if(e.name!=="AbortError")setError(e.message);}
      finally {if(!controller.signal.aborted)setLoading(false);}
    }
    load(); return ()=>controller.abort();
  },[refreshKey]);
  useEffect(()=>{if(!mobileOpen)return;const close=e=>{if(e.key==="Escape")setMobileOpen(false);};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close);},[mobileOpen]);
  async function handleLogout(){try{const res=await fetch("/api/auth/logout",{method:"POST"});if(!res.ok)throw new Error("Logout failed");router.push("/login");router.refresh();}catch(e){console.error(e);window.alert("Logout failed. Please try again.");}}
  const available = !loading && !error;
  const percent = v => available && Number.isFinite(v) ? `${v.toFixed(1)}%` : "—";
  const margin = stats.sale > 0 ? stats.profit / stats.sale * 100 : NaN;
  const purchaseRatio = stats.sale > 0 ? stats.purchase / stats.sale * 100 : NaN;
  const kpis = [
    {title:"Total Purchases",value:stats.purchase,label:"Purchase expenditure",icon:"↙",color:"text-violet-400",glow:"bg-violet-500/20"},
    {title:"Total Sales Revenue",value:stats.sale,label:"Sales revenue",icon:"↗",color:"text-blue-400",glow:"bg-blue-500/20"},
    {title:"Gross Profit",value:stats.profit,label:"Reported gross profit",icon:"₹",color:stats.profit>=0?"text-emerald-400":"text-red-400",glow:"bg-emerald-500/20"},
  ];
  function navItem(m,active=false){return <Link key={m.href} href={m.href} prefetch={false} onClick={()=>setMobileOpen(false)} title={m.title} aria-current={active?"page":undefined} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${active?"bg-blue-600 text-white shadow-lg shadow-blue-600/20":"text-slate-300 hover:bg-white/10 hover:text-white"}`}><span className="w-6 shrink-0 text-center text-lg" aria-hidden="true">{m.icon}</span><span className={collapsed?"lg:hidden":""}>{m.title}</span></Link>;}
  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-200 font-sans selection:bg-blue-500/30">
      {mobileOpen&&<button aria-label="Close navigation" onClick={()=>setMobileOpen(false)} className="fixed inset-0 z-40 bg-black/60 lg:hidden"/>}
      <aside id="dashboard-navigation" className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-white/10 bg-[#111827] transition-all duration-300 ${mobileOpen?"translate-x-0":"-translate-x-full"} lg:translate-x-0 ${collapsed?"lg:w-20":"lg:w-64"}`}>
        <div className="flex h-20 shrink-0 items-center gap-3 border-b border-white/10 px-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-xl font-black text-white">S</div>
          <div className={`min-w-0 ${collapsed?"lg:hidden":""}`}><h1 className="text-sm font-bold text-white">SUDHA CHEMICALS</h1><p className="text-xs text-slate-400">Admin Panel</p></div>
          <button className="ml-auto lg:hidden" aria-label="Close menu" onClick={()=>setMobileOpen(false)}>✕</button>
        </div>
        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-5">
          <p className={`mb-2 px-3 text-[10px] font-bold tracking-widest text-slate-500 ${collapsed?"lg:hidden":""}`}>WORKSPACE</p>
          <div className="space-y-1">{navItem({title:"Dashboard",href:"/dashboard",icon:"▦"},true)}{modules.filter(m=>!m.adminGroup).map(m=>navItem(m))}</div>
          <div className="my-4 border-t border-white/10"/>
          <p className={`mb-2 px-3 text-[10px] font-bold tracking-widest text-slate-500 ${collapsed?"lg:hidden":""}`}>ADMINISTRATION</p>
          <div className="space-y-1">{modules.filter(m=>m.adminGroup).map(m=>navItem(m))}</div>
        </nav>
        <div className="border-t border-white/10 p-3"><button onClick={handleLogout} title="Logout" className="flex w-full items-center gap-3 rounded-xl bg-red-500/10 px-3 py-3 text-sm font-semibold text-red-400 hover:bg-red-500/20"><span className="w-6 shrink-0 text-center">↪</span><span className={collapsed?"lg:hidden":""}>Logout</span></button></div>
      </aside>
      <div className={`min-w-0 transition-all duration-300 ${collapsed?"lg:ml-20":"lg:ml-64"}`}>
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-white/10 bg-[#0B1120]/90 px-4 py-4 backdrop-blur-xl sm:px-6">
          <div className="flex items-center gap-3"><button aria-label="Open menu" aria-expanded={mobileOpen} aria-controls="dashboard-navigation" onClick={()=>setMobileOpen(true)} className="rounded-lg border border-white/10 p-2 lg:hidden">☰</button><button aria-label={collapsed?"Expand sidebar":"Collapse sidebar"} aria-expanded={!collapsed} aria-controls="dashboard-navigation" onClick={()=>setCollapsed(v=>!v)} className="hidden rounded-lg border border-white/10 p-2 hover:bg-white/10 lg:block">☰</button><div><p className="font-bold text-white">Dashboard</p><p className="text-xs text-slate-400">Business Intelligence</p></div></div>
          <div className="text-right text-xs text-slate-400 sm:text-sm">📅 {currentDate||"Loading date..."}</div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <section className="relative mb-8 overflow-hidden rounded-3xl border border-blue-500/20 bg-gradient-to-br from-[#172554] via-[#111827] to-[#0B1120] p-6 sm:p-8">
            <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-blue-500/10 blur-3xl"/>
            <div className="relative flex flex-wrap items-center justify-between gap-5">
              <div><p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-blue-300">Business intelligence / Overview</p><h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">Financial Dashboard</h2><p className="mt-2 text-sm text-slate-400">Monitor your purchases, revenue and profitability in one place.</p></div>
              <button disabled={loading||tenderLoading||supplyLoading} onClick={()=>setRefreshKey(v=>v+1)} className="rounded-xl border border-white/15 bg-white/10 px-4 py-3 text-sm font-semibold text-white transition hover:bg-white/20 disabled:opacity-50">↻ {loading||tenderLoading||supplyLoading?"Refreshing...":"Refresh data"}</button>
            </div>
          </section>
          {error&&<p role="status" className="mb-5 rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-300">{error}</p>}
          <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-lg font-bold text-white">Financial summary</h3><span className="text-xs text-slate-400">{loading?"Loading...":error?"Unavailable":"Dashboard totals"}</span></div>
          <div className="mb-8 grid gap-4 md:grid-cols-3">
            {kpis.map(k=><article key={k.title} className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#111827] p-5 sm:p-6"><div className={`pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full blur-2xl ${k.glow}`}/><div className="relative flex items-center justify-between gap-2"><p className="text-sm font-medium text-slate-400">{k.title}</p><span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xl ${k.glow} ${k.color}`}>{k.icon}</span></div><h3 className={`relative mt-5 break-words text-2xl font-bold tracking-tight xl:text-3xl ${k.title==="Gross Profit"?k.color:"text-white"}`}>{loading?"...":error?"—":money(k.value)}</h3><p className="mt-3 text-xs text-slate-400">{k.label}</p></article>)}
          </div>
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <section className="min-w-0 rounded-2xl border border-white/10 bg-[#111827] p-5 sm:p-6"><div className="mb-8 flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-bold text-white">Financial Overview</h3><p className="mt-1 text-xs text-slate-400">Purchase and sales comparison</p></div><div className="flex gap-4 text-xs font-semibold"><span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-violet-500"/>Purchase</span><span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-blue-500"/>Sale</span></div></div><div className="h-[340px] w-full">{!available?<div className="flex h-full items-center justify-center text-sm text-slate-400">{loading?"Loading analytics...":"Financial analytics unavailable"}</div>:<FinancialChart purchase={stats.purchase} sale={stats.sale}/>}</div></section>
            <section className="rounded-2xl border border-white/10 bg-[#111827] p-5 sm:p-6"><h3 className="text-lg font-bold text-white">Performance insights</h3><p className="mt-1 text-xs text-slate-400">Calculated from dashboard totals</p><div className="mt-6 space-y-5">{[{title:"Gross profit margin",value:margin,color:margin<0?"bg-red-500":"bg-emerald-500",desc:"Gross profit ÷ sales revenue"},{title:"Purchase-to-sales ratio",value:purchaseRatio,color:"bg-violet-500",desc:"Purchases ÷ sales revenue"}].map(item=><div key={item.title} className="rounded-xl border border-white/5 bg-white/[0.03] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-300">{item.title}</p><strong className="text-xl text-white">{percent(item.value)}</strong></div><div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full ${item.color}`} style={{width:`${available&&Number.isFinite(item.value)?Math.min(100,Math.max(0,item.value)):0}%`}}/></div><p className="mt-3 text-xs text-slate-500">{item.desc}</p></div>)}</div><p className="mt-5 text-xs leading-relaxed text-slate-500">Ratios are unavailable when sales revenue is zero or negative. Bars are limited to 0–100% for display.</p></section>
          </div>
          <section className="mt-8 rounded-3xl border border-emerald-500/20 bg-[#111827] p-5 sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">Tender intelligence</p><h3 className="mt-2 text-xl font-bold text-white">Tender & Contract Overview</h3><p className="mt-1 text-xs text-slate-400">Stage 1 awards · Stage 2 purchase orders · Security deposits</p></div>
              <div className="flex flex-wrap gap-2"><Link href="/tenders" className="rounded-xl border border-white/10 px-4 py-2 text-sm text-white hover:bg-white/10">Stage 1 →</Link><Link href="/tenders/awarded" className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">Stage 2 →</Link></div>
            </div>
            {tenderError&&<p role="status" className="mb-4 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-300">{tenderError}</p>}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                ["Total Tenders","total","📋","All Stage 1 records"],
                ["Awarded Tenders","awarded","🏆","L1 / L2 awarded"],
                ["Pending Tenders","pending","◷","Awaiting award decision"],
                ["PO Pending","po_pending","📑","Awarded without Stage 2"],
                ["Active Contracts","active","✓","Awarded and within contract dates"],
                ["Expiring Contracts","expiring","⚠","Active · next 30 days"],
                ["Total Contract Value","contract_value","₹","All saved Stage 2 records"],
                ["Pending Security Deposit","pending_sd","₹","Outstanding across all saved records"]
              ].map(([label,key,icon,desc])=><article key={key} className="rounded-2xl border border-white/10 bg-[#0B1120] p-4"><div className="flex items-center justify-between gap-2"><p className="text-sm text-slate-400">{label}</p><span className="rounded-lg bg-emerald-500/10 p-2 text-emerald-400">{icon}</span></div><p className="mt-4 break-words text-2xl font-bold text-white">{tenderLoading?"…":!tenderStats?"—":key==="contract_value"||key==="pending_sd"?new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(tenderStats[key]):new Intl.NumberFormat("en-IN").format(tenderStats[key])}</p><p className="mt-2 text-xs text-slate-500">{desc}</p></article>)}
            </div>
          </section>
          <section className="mt-8 rounded-3xl border border-emerald-500/20 bg-[#111827] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">Stage 03</p><h3 className="mt-2 text-xl font-bold text-white">Supply Overview</h3><p className="mt-1 text-xs text-slate-400">Live PO quantities, amendments and supply bills</p></div><Link href="/tenders/supply" className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">Supply Management →</Link></div>
            {supplyError&&<p role="alert" className="mt-4 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-300">{supplyError}</p>}
            <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1120] p-4"><p className="text-sm text-slate-400">Total Purchase Orders (all units)</p><p className="mt-2 text-2xl font-bold text-white">{supplyLoading?"…":supplyError?"—":supplyNumber(supplyRows.reduce((sum,r)=>sum+Number(r.poCount),0))}</p></div>
            <div className="my-4 flex flex-wrap gap-2" aria-label="Quantity unit">{["MT","KG","L","BAG"].map(u=><button key={u} type="button" aria-pressed={supplyUnit===u} onClick={()=>setSupplyUnit(u)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${supplyUnit===u?"bg-emerald-600 text-white":"bg-white/5 text-slate-300 hover:bg-white/10"}`}>{u}</button>)}</div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[["Total Supply QTY","total","text-white"],["Total Supplied","supplied","text-blue-400"],["Remaining Supply","remaining","text-amber-400"],["Total Received","received","text-emerald-400"],["Pending Receipt QTY","pending","text-slate-300"],["Total Shortage","shortage","text-red-400"]].map(([label,key,color])=><article key={key} className="rounded-2xl border border-white/10 bg-[#0B1120] p-4"><p className="text-sm text-slate-400">{label}</p><p className={`mt-3 break-words text-2xl font-bold ${color}`}>{supplyLoading?"…":supplyError?"—":`${supplyNumber(supply[key])} ${supplyUnit}`}</p></article>)}</div>
            <div className="mt-4 rounded-xl border border-white/10 bg-[#0B1120] p-4"><div className="flex justify-between gap-2 text-sm"><span>Supply Progress</span><strong>{supplyLoading?"…":supplyError?"—":`${supplyProgress.toFixed(2)}%`}</strong></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-emerald-500" style={{width:`${supplyLoading||supplyError?0:Math.max(0,Math.min(100,supplyProgress))}%`}}/></div></div>
          </section>
          <footer className="mt-8 border-t border-white/10 py-5 text-xs text-slate-500">Sudha Chemicals · Business Intelligence</footer>
        </main>
      </div>
    </div>
  );
}
