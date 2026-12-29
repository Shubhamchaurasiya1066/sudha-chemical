
"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import Link from "next/link";

const INVENTORY_UNITS = ["L", "KG", "MT", "BAG"];

function formatCurrency(value) {
  const amount = Number(value);

  if (!Number.isFinite(amount)) return "₹0.00";

  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatQty(value) {
  const num = Number(value);

  if (!Number.isFinite(num)) return "0";

  return num.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  });
}

function makeKey(companyCode, productId, itemName, unit) {
  return [
    String(companyCode || "").trim().toUpperCase(),
    String(productId || `legacy:${String(itemName || "").trim().toLowerCase()}`),
    String(unit || "").trim().toUpperCase(),
  ].join("::");
}

function getNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

export default function InventoryPage() {
  const [inventory, setInventory] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [dispatches, setDispatches] = useState([]);
  const [companies, setCompanies] = useState([]);

  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);

  const [errorMsg, setErrorMsg] = useState("");
  const [search, setSearch] = useState("");
  const [selectedCompany, setSelectedCompany] = useState("ALL");

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg("");

      const res = await fetch("/api/inventory", {
        method: "GET",
        cache: "no-store",
      });

      const contentType = res.headers.get("content-type");

      if (
        !res.ok ||
        !contentType ||
        !contentType.includes("application/json")
      ) {
        throw new Error(
          "Session expire ho gaya hai ya Inventory API me error hai. Please refresh karein."
        );
      }

      const data = await res.json();

      if (!res.ok || data.success === false) {
        throw new Error(data.error || "Inventory load nahi ho paya.");
      }

      setInventory(
        Array.isArray(data.inventory) ? data.inventory : []
      );

      setPurchases(
        Array.isArray(data.purchases) ? data.purchases : []
      );

      setDispatches(
        Array.isArray(data.dispatches) ? data.dispatches : []
      );

      setCompanies(
        Array.isArray(data.companies) ? data.companies : []
      );

    } catch (error) {
      console.error("Failed to load inventory:", error);
      setErrorMsg(error.message || "Inventory data load karne me dikkat aayi.");
    } finally {
      setReady(true);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
// eslint-disable-next-line react-hooks/set-state-in-effect -- This effect intentionally synchronizes state with an external source or route change.
    fetchData();
  }, [fetchData]);

  // ==========================================
  // PURCHASE VALUE + QUANTITY
  // ==========================================

  const computedItems = useMemo(() => {
    const financialMap = new Map();

    const ensureFinancial = (companyCode, productId, itemName, unit) => {
      const key = makeKey(companyCode, productId, itemName, unit);

      if (!financialMap.has(key)) {
        financialMap.set(key, {
          purchaseQty: 0,
          purchaseValue: 0,
          saleQty: 0,
          saleValue: 0,
        });
      }

      return financialMap.get(key);
    };

    // Purchase values
    purchases.forEach((order) => {
      if (!order) return;

      const companyCode = order.company_code || order.companyCode;
      const productId = order.product_id || order.productId || null;
      const itemName = order.item_name || order.itemName;
      const unit = String(
        order.qty_unit || order.qtyUnit || ""
      ).trim().toUpperCase();

      if (
        !companyCode ||
        !itemName ||
        !INVENTORY_UNITS.includes(unit)
      ) {
        return;
      }

      const item = ensureFinancial(companyCode, productId, itemName, unit);

      const qty = getNumber(order.qty);
      const price = getNumber(
        order.billing_price ?? order.billingPrice ??
        order.actual_price ?? order.actualPrice
      );

      item.purchaseQty += qty;
      item.purchaseValue += qty * price;
    });

    // Actual dispatch values
    dispatches.forEach((order) => {
      if (!order) return;

      const companyCode = order.company_code || order.companyCode;
      const productId = order.product_id || order.productId || null;
      const itemName = order.item_name || order.itemName;
      const unit = String(
        order.qty_unit || order.qtyUnit || ""
      ).trim().toUpperCase();

      if (
        !companyCode ||
        !itemName ||
        !INVENTORY_UNITS.includes(unit)
      ) {
        return;
      }

      const item = ensureFinancial(companyCode, productId, itemName, unit);

      const qty = getNumber(order.qty);
      const rate = getNumber(order.rate);

      item.saleQty += qty;
      item.saleValue += qty * rate;
    });

    // Merge financial data with authoritative Ledger balances.
    return inventory.map((stock) => {
      const companyCode = stock.companyCode;
      const productId = stock.productId || null;
      const itemName = stock.itemName;
      const unit = String(stock.unit || "").toUpperCase();

      const key = makeKey(companyCode, productId, itemName, unit);

      const financial = financialMap.get(key) || {
        purchaseQty: 0,
        purchaseValue: 0,
        saleQty: 0,
        saleValue: 0,
      };

      const avgPurchaseRate =
        financial.purchaseQty > 0
          ? financial.purchaseValue / financial.purchaseQty
          : 0;

      const avgSaleRate =
        financial.saleQty > 0
          ? financial.saleValue / financial.saleQty
          : 0;

      const physicalQty = getNumber(stock.physicalQty);
      const reservedQty = getNumber(stock.reservedQty);
      const availableQty = getNumber(stock.availableQty);

      const remainingPurchaseValue =
        financial.purchaseValue -
        financial.saleQty * avgPurchaseRate;

      const remainingAverageCost =
        physicalQty > 0
          ? Math.max(remainingPurchaseValue, 0) / physicalQty
          : 0;

      const profit =
        financial.saleValue -
        financial.saleQty * avgPurchaseRate;

      return {
        ...stock,

        companyCode,
        companyName: stock.companyName || companyCode,

        openingQty: getNumber(stock.openingQty),
        purchaseQty: getNumber(stock.purchaseQty),
        dispatchQty: getNumber(stock.dispatchQty),

        physicalQty,
        reservedQty,
        availableQty,

        purchaseValue: financial.purchaseValue,
        saleValue: financial.saleValue,

        avgPurchaseRate,
        avgSaleRate,
        remainingAverageCost,

        profit,
      };
    });
  }, [inventory, purchases, dispatches]);

  // ==========================================
  // FILTERS
  // ==========================================

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    return computedItems.filter((item) => {
      const matchesCompany =
        selectedCompany === "ALL" ||
        item.companyCode === selectedCompany;

      const matchesSearch =
        !q ||
        String(item.itemName || "").toLowerCase().includes(q) ||
        String(item.unit || "").toLowerCase().includes(q) ||
        String(item.companyName || "").toLowerCase().includes(q) ||
        String(item.companyCode || "").toLowerCase().includes(q);

      return matchesCompany && matchesSearch;
    });
  }, [computedItems, search, selectedCompany]);

  // ==========================================
  // SUMMARY
  // Do not add different units together.
  // ==========================================

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, item) => ({
        purchaseValue: acc.purchaseValue + item.purchaseValue,
        saleValue: acc.saleValue + item.saleValue,
        physicalProducts: acc.physicalProducts + 1,
        reservedOrders:
          acc.reservedOrders + getNumber(item.reservedOrderCount),
        reservedValue:
          acc.reservedValue + item.reservedQty,
        profit: acc.profit + item.profit,
      }),
      {
        purchaseValue: 0,
        saleValue: 0,
        physicalProducts: 0,
        reservedOrders: 0,
        reservedValue: 0,
        profit: 0,
      }
    );
  }, [filtered]);

  // ==========================================
  // COMPANY LABEL
  // ==========================================

  const selectedCompanyName =
    selectedCompany === "ALL"
      ? "All Companies"
      : companies.find((company) => company.code === selectedCompany)?.name ||
        selectedCompany;

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">

      {/* HEADER */}
      <header className="sticky top-0 z-20 bg-slate-950 text-white shadow-md">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between lg:px-8">

          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-lg font-black shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-500"
            >
              S
            </Link>

            <div>
              <p className="text-lg font-bold tracking-wide">
                Inventory & Stock
              </p>
              <p className="text-xs text-slate-400">
                Company Wise Live Inventory Management
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/sheet"
              className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold transition hover:bg-slate-700"
            >
              📊 Order Book
            </Link>

            <Link
              href="/purchase-order"
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-bold transition hover:bg-violet-500"
            >
              + Purchase
            </Link>

            <Link
              href="/sales-order"
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold transition hover:bg-blue-500"
            >
              + Sale
            </Link>

            <button
              type="button"
              onClick={fetchData}
              disabled={loading}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-bold transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? "Refreshing..." : "↻ Refresh"}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] px-4 py-8 sm:px-6 lg:px-8">

        {/* TITLE */}
        <div className="mb-7 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-slate-800">
              Inventory Management
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              Physical stock, sales reservations and available stock.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-2 shadow-sm">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Current View
            </p>
            <p className="mt-0.5 text-sm font-bold text-slate-800">
              {selectedCompanyName}
            </p>
          </div>
        </div>

        {/* ERROR */}
        {errorMsg && (
          <div className="mb-6 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700 sm:flex-row sm:items-center sm:justify-between">
            <span>⚠️ {errorMsg}</span>

            <button
              type="button"
              onClick={fetchData}
              className="rounded-lg bg-red-100 px-4 py-2 text-xs font-bold hover:bg-red-200"
            >
              Retry
            </button>
          </div>
        )}

        {/* SUMMARY CARDS */}
        <div className="mb-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Total Purchase Value
              </p>
              <span className="rounded-lg bg-violet-100 px-2.5 py-1 text-lg">
                📥
              </span>
            </div>

            <p className="mt-3 text-2xl font-black text-violet-700">
              {formatCurrency(totals.purchaseValue)}
            </p>

            <p className="mt-1 text-xs font-semibold text-slate-400">
              Selected company / companies
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Total Dispatch Value
              </p>
              <span className="rounded-lg bg-blue-100 px-2.5 py-1 text-lg">
                🚚
              </span>
            </div>

            <p className="mt-3 text-2xl font-black text-blue-700">
              {formatCurrency(totals.saleValue)}
            </p>

            <p className="mt-1 text-xs font-semibold text-slate-400">
              Actual dispatched goods
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Inventory Products
              </p>
              <span className="rounded-lg bg-amber-100 px-2.5 py-1 text-lg">
                📦
              </span>
            </div>

            <p className="mt-3 text-2xl font-black text-amber-600">
              {formatQty(totals.physicalProducts)}
            </p>

            <p className="mt-1 text-xs font-semibold text-slate-400">
              Company + Product + Unit combinations
            </p>
          </div>

          <div className={`rounded-2xl border p-5 shadow-sm ${
            totals.profit >= 0
              ? "border-emerald-200 bg-emerald-50"
              : "border-red-200 bg-red-50"
          }`}>
            <div className="flex items-center justify-between">
              <p className={`text-xs font-bold uppercase tracking-wider ${
                totals.profit >= 0 ? "text-emerald-700" : "text-red-700"
              }`}>
                {totals.profit >= 0 ? "Estimated Profit" : "Estimated Loss"}
              </p>

              <span className="rounded-lg bg-white/70 px-2.5 py-1 text-lg">
                📈
              </span>
            </div>

            <p className={`mt-3 text-2xl font-black ${
              totals.profit >= 0 ? "text-emerald-800" : "text-red-800"
            }`}>
              {formatCurrency(Math.abs(totals.profit))}
            </p>

            <p className="mt-1 text-xs font-semibold text-slate-500">
              Dispatch value - estimated purchase cost
            </p>
          </div>
        </div>

        {/* STOCK SUMMARY INFO */}
        <div className="mb-6 grid gap-3 sm:grid-cols-2">

          <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
              Reservation Information
            </p>
            <p className="mt-1 text-sm font-bold text-blue-900">
              {formatQty(totals.reservedOrders)} Active Reserved Orders
            </p>
            <p className="mt-1 text-xs text-blue-700">
              Reserved stock is deducted from Physical Stock to calculate Available Stock.
            </p>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-amber-700">
              Stock Calculation
            </p>
            <p className="mt-1 text-sm font-bold text-amber-900">
              Available Stock = Physical Stock - Reserved Stock
            </p>
            <p className="mt-1 text-xs text-amber-700">
              Different units (L, KG, MT, BAG) are maintained separately.
            </p>
          </div>
        </div>

        {/* FILTERS */}
        <div className="mb-5 grid gap-3 sm:grid-cols-2">

          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Select Company
            </label>

            <select
              value={selectedCompany}
              onChange={(e) => setSelectedCompany(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10"
            >
              <option value="ALL">All Companies</option>

              {companies.map((company) => (
                <option key={company.code} value={company.code}>
                  {company.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Search Inventory
            </label>

            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search product, unit or company..."
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none shadow-sm transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10"
            />
          </div>
        </div>

        {/* INVENTORY TABLE */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">

          <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-black text-slate-800">
                Company Wise Stock Register
              </h2>

              <p className="mt-0.5 text-xs text-slate-500">
                Live ledger balances and pending order reservations
              </p>
            </div>

            <span className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600">
              {filtered.length} Records
            </span>
          </div>

          {!ready ? (
            <div className="animate-pulse p-12 text-center text-sm font-bold text-slate-400">
              Loading inventory data...
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-3xl">
                📦
              </div>

              <h3 className="mt-5 text-lg font-bold text-slate-700">
                No inventory data found
              </h3>

              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
                Purchase entries and dispatch entries will appear here once their Inventory Ledger records are created.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1550px] whitespace-nowrap text-left text-sm">

                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-4 font-bold">Company / Product</th>

                    <th className="bg-amber-50 px-4 py-4 text-right font-bold">
                      Opening
                    </th>

                    <th className="bg-violet-50/70 px-4 py-4 text-right font-bold">
                      Purchase
                    </th>

                    <th className="bg-blue-50/70 px-4 py-4 text-right font-bold">
                      Dispatch
                    </th>

                    <th className="bg-slate-100 px-4 py-4 text-right font-bold">
                      Physical Stock
                    </th>

                    <th className="bg-orange-50 px-4 py-4 text-right font-bold">
                      Reserved
                    </th>

                    <th className="bg-emerald-50 px-4 py-4 text-right font-bold">
                      Available
                    </th>

                    <th className="px-4 py-4 text-right font-bold">
                      Avg Purchase Rate
                    </th>

                    <th className="px-4 py-4 text-right font-bold">
                      Purchase Value
                    </th>

                    <th className="px-4 py-4 text-right font-bold">
                      Avg Sale Rate
                    </th>

                    <th className="px-4 py-4 text-right font-bold">
                      Dispatch Value
                    </th>

                    <th className="px-4 py-4 text-right font-bold">
                      Profit / Loss
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filtered.map((item, idx) => (
                    <tr
                      key={`${item.companyCode}-${item.itemName}-${item.unit}-${idx}`}
                      className="transition-colors hover:bg-slate-50"
                    >

                      {/* COMPANY + ITEM */}
                      <td className="px-4 py-4">
                        <p className="mb-1 text-[10px] font-black uppercase tracking-wider text-emerald-700">
                          {item.companyCode}
                        </p>

                        <p className="max-w-[240px] whitespace-normal text-sm font-bold text-slate-800">
                          {item.itemName}
                        </p>

                        <p className="mt-1 text-[11px] font-semibold text-slate-400">
                          {item.companyName}
                        </p>

                        <span className="mt-2 inline-block rounded-md bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-600">
                          {item.unit}
                        </span>
                      </td>

                      {/* OPENING */}
                      <td className="bg-amber-50/30 px-4 py-4 text-right font-semibold tabular-nums text-slate-700">
                        {formatQty(item.openingQty)}
                      </td>

                      {/* PURCHASE */}
                      <td className="bg-violet-50/30 px-4 py-4 text-right font-semibold tabular-nums text-violet-700">
                        {formatQty(item.purchaseQty)}
                      </td>

                      {/* DISPATCH */}
                      <td className="bg-blue-50/30 px-4 py-4 text-right font-semibold tabular-nums text-blue-700">
                        {formatQty(item.dispatchQty)}
                      </td>

                      {/* PHYSICAL STOCK */}
                      <td className="bg-slate-50 px-4 py-4 text-right font-black tabular-nums text-slate-800">
                        {formatQty(item.physicalQty)}
                      </td>

                      {/* RESERVED */}
                      <td className="bg-orange-50/30 px-4 py-4 text-right font-bold tabular-nums text-orange-700">
                        {formatQty(item.reservedQty)}
                      </td>

                      {/* AVAILABLE */}
                      <td className={`bg-emerald-50/30 px-4 py-4 text-right font-black tabular-nums ${
                        item.availableQty < 0
                          ? "text-red-700"
                          : "text-emerald-700"
                      }`}>
                        {formatQty(item.availableQty)}
                      </td>

                      {/* AVG PURCHASE RATE */}
                      <td className="px-4 py-4 text-right tabular-nums text-slate-500">
                        {formatCurrency(item.avgPurchaseRate)}
                      </td>

                      {/* PURCHASE VALUE */}
                      <td className="px-4 py-4 text-right font-semibold tabular-nums text-violet-700">
                        {formatCurrency(item.purchaseValue)}
                      </td>

                      {/* AVG SALE RATE */}
                      <td className="px-4 py-4 text-right tabular-nums text-slate-500">
                        {formatCurrency(item.avgSaleRate)}
                      </td>

                      {/* DISPATCH VALUE */}
                      <td className="px-4 py-4 text-right font-semibold tabular-nums text-blue-700">
                        {formatCurrency(item.saleValue)}
                      </td>

                      {/* PROFIT / LOSS */}
                      <td className={`px-4 py-4 text-right font-bold tabular-nums ${
                        item.profit > 0
                          ? "text-emerald-700"
                          : item.profit < 0
                            ? "text-red-700"
                            : "text-slate-500"
                      }`}>
                        {formatCurrency(item.profit)}
                      </td>
                    </tr>
                  ))}
                </tbody>

              </table>
            </div>
          )}
        </section>

        {/* FOOTER */}
        <p className="mt-6 text-center text-xs font-semibold text-slate-400">
          Sudha Chemicals · Company Wise Inventory Management
        </p>

      </div>
    </main>
  );
}
