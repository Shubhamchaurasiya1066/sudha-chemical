
"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import SmartProductSelector from "@/components/SmartProductSelector";

const COMPANIES = [
  { code: "SCC", name: "SUDHA CHEMICAL COMPANY" },
  { code: "SCP", name: "SUDHA CORE CHEMICAL PRIVATE LIMITED" },
  { code: "NAG", name: "M/S NIRMAL AGENCIES (GWALIOR)" },
  { code: "NAB", name: "M/S NIRMAL AGENCIES (BILASPUR)" },
];

const UNITS = ["L", "KG", "MT", "BAG"];
const PENDING_ADJUSTMENT_REQUEST_STORAGE_KEY = "sudha.inventory-adjustment.pending-create.v1";
const ADJUSTMENT_REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function hashAdjustmentPayload(serializedPayload) {
  const bytes = new TextEncoder().encode(serializedPayload);
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function createAdjustmentRequestId() {
  if (window.crypto.randomUUID) return window.crypto.randomUUID();
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getToday() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(value) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function StockAdjustmentsPage() {
  const [form, setForm] = useState({
    company_code: "SCC",
    item_name: "",
    product_id: "",
    adjustment_type: "IN",
    quantity: "",
    unit: "MT",
    transaction_date: "",
    remarks: "",
  });

  const [adjustments, setAdjustments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalRecords, setTotalRecords] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [summary, setSummary] = useState({ totalIn: 0, totalOut: 0 });
  const [search, setSearch] = useState("");
  const [companyFilter, setCompanyFilter] = useState("ALL");
  const [unitFilter, setUnitFilter] = useState("ALL");
  const [movementFilter, setMovementFilter] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const savingRef = useRef(false);
  const pendingAdjustmentRequestRef = useRef(null);

  // Date is initialized only in the browser after mounting.
  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      setForm((prev) => ({
        ...prev,
        transaction_date: getToday(),
      }));
    });

    return () => window.cancelAnimationFrame(frameId);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadAdjustments() {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
        if (search.trim()) params.set("search", search.trim());
        if (companyFilter !== "ALL") params.set("companyCode", companyFilter);
        if (unitFilter !== "ALL") params.set("unit", unitFilter);
        if (movementFilter !== "ALL") params.set("movement", movementFilter);
        if (dateFrom) params.set("dateFrom", dateFrom);
        if (dateTo) params.set("dateTo", dateTo);

        const response = await fetch(`/api/inventory/adjustments?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || "Failed to load adjustments");

        setAdjustments(data.adjustments || []);
        setTotalRecords(Number(data.pagination?.totalRecords) || 0);
        setTotalPages(Number(data.pagination?.totalPages) || 0);
        setSummary(data.summary || { totalIn: 0, totalOut: 0 });
        if (data.pagination?.page && data.pagination.page !== page) setPage(data.pagination.page);
      } catch (err) {
        if (err.name !== "AbortError") setError(err.message || "Failed to load adjustment history");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadAdjustments();
    return () => controller.abort();
  }, [page, pageSize, search, companyFilter, unitFilter, movementFilter, dateFrom, dateTo, refreshKey]);

  function refreshAdjustments() {
    setRefreshKey((value) => value + 1);
  }

  function handleChange(e) {
    const { name, value } = e.target;

    setForm((prev) => ({
      ...prev,
      [name]: value,
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();

    if (savingRef.current) return;
    savingRef.current = true;

    setError("");
    setSuccess("");

    if (!form.item_name.trim()) {
      savingRef.current = false;
      setError("Please enter product name.");
      return;
    }

    if (!form.quantity || Number(form.quantity) <= 0) {
      savingRef.current = false;
      setError("Please enter a valid quantity.");
      return;
    }

    if (!form.transaction_date) {
      savingRef.current = false;
      setError("Please select adjustment date.");
      return;
    }

    try {
      setSaving(true);

      const requestBody = {
        ...form,
        quantity: Number(form.quantity),
        item_name: form.item_name.trim(),
        productId: form.product_id || null,
      };
      const serializedRequestBody = JSON.stringify(requestBody);
      const payloadHash = await hashAdjustmentPayload(serializedRequestBody);
      let pending = pendingAdjustmentRequestRef.current;
      if (!pending) {
        try {
          pending = JSON.parse(
            window.sessionStorage.getItem(PENDING_ADJUSTMENT_REQUEST_STORAGE_KEY) || "null"
          );
        } catch {
          pending = null;
        }
      }
      if (!pending || pending.completed || pending.payloadHash !== payloadHash || !ADJUSTMENT_REQUEST_ID_PATTERN.test(pending.requestId || "")) {
        pending = { requestId: createAdjustmentRequestId(), payloadHash };
      }
      pendingAdjustmentRequestRef.current = pending;
      try {
        window.sessionStorage.setItem(
          PENDING_ADJUSTMENT_REQUEST_STORAGE_KEY,
          JSON.stringify(pending)
        );
      } catch {
        // The in-memory key remains stable for retries during this page session.
      }

      const response = await fetch("/api/inventory/adjustments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": pending.requestId,
        },
        body: serializedRequestBody,
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to save adjustment");
      }

      const completedPending = {
        ...pendingAdjustmentRequestRef.current,
        completed: true,
      };
      pendingAdjustmentRequestRef.current = completedPending;
      try {
        window.sessionStorage.setItem(
          PENDING_ADJUSTMENT_REQUEST_STORAGE_KEY,
          JSON.stringify(completedPending)
        );
        window.sessionStorage.removeItem(PENDING_ADJUSTMENT_REQUEST_STORAGE_KEY);
      } catch {
        // A completed marker prevents reuse if session storage cleanup fails.
      }

      setSuccess("Stock adjustment saved successfully!");

      setForm((prev) => ({
        ...prev,
        item_name: "",
        product_id: "",
        quantity: "",
        remarks: "",
        transaction_date: getToday(),
      }));

      setPage(1);
      refreshAdjustments();
    } catch (err) {
      setError(err.message || "Something went wrong");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function handleReset() {
    setForm({
      company_code: "SCC",
      item_name: "",
      product_id: "",
      adjustment_type: "IN",
      quantity: "",
      unit: "MT",
      transaction_date: getToday(),
      remarks: "",
    });

    setError("");
    setSuccess("");
  }

  const totalIn = summary.totalIn;
  const totalOut = summary.totalOut;

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">

        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              Stock Adjustment
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Manage manual stock increase and decrease entries.
            </p>
          </div>

          <Link
            href="/inventory"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-center text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            ← Back to Inventory
          </Link>
        </div>

        {/* Summary */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Total Adjustments</p>
            <p className="mt-2 text-3xl font-bold text-slate-900">
              {totalRecords}
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Stock IN Entries</p>
            <p className="mt-2 text-3xl font-bold text-emerald-600">
              {totalIn}
            </p>
          </div>

          <div className="rounded-xl border border-red-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Stock OUT Entries</p>
            <p className="mt-2 text-3xl font-bold text-red-600">
              {totalOut}
            </p>
          </div>
        </div>

        {/* Entry Form */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:p-7">
          <div className="mb-6">
            <h2 className="text-lg font-bold text-slate-900">
              New Stock Adjustment
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Enter the details of the stock adjustment.
            </p>
          </div>

          {error && (
            <div className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          {success && (
            <div className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              {success}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">

              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Company *
                </label>
                <select
                  name="company_code"
                  value={form.company_code}
                  onChange={handleChange}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm outline-none focus:border-blue-500"
                >
                  {COMPANIES.map((company) => (
                    <option key={company.code} value={company.code}>
                      {company.code} - {company.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Product Name *
                </label>
                <SmartProductSelector key={form.item_name} name="item_name" label="" required value={form.item_name}
                  onChange={(item_name, product) => setForm((previous) => ({
                    ...previous,
                    item_name,
                    product_id: product?.id || "",
                  }))} />
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Adjustment Type *
                </label>
                <select
                  name="adjustment_type"
                  value={form.adjustment_type}
                  onChange={handleChange}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm outline-none focus:border-blue-500"
                >
                  <option value="IN">Stock IN (+)</option>
                  <option value="OUT">Stock OUT (-)</option>
                </select>
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Quantity *
                </label>
                <input
                  type="number"
                  name="quantity"
                  value={form.quantity}
                  onChange={handleChange}
                  placeholder="Enter quantity"
                  min="0.000001"
                  step="any"
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Unit *
                </label>
                <select
                  name="unit"
                  value={form.unit}
                  onChange={handleChange}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm outline-none focus:border-blue-500"
                >
                  {UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Adjustment Date *
                </label>
                <input
                  type="date"
                  name="transaction_date"
                  value={form.transaction_date}
                  onChange={handleChange}
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div className="md:col-span-2 lg:col-span-3">
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Remarks / Reason
                </label>
                <textarea
                  name="remarks"
                  value={form.remarks}
                  onChange={handleChange}
                  rows={3}
                  placeholder="Enter reason for stock adjustment..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-slate-100 pt-5 sm:flex-row">
              <button
                type="submit"
                disabled={saving || !form.transaction_date}
                className="rounded-lg bg-blue-600 px-7 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save Adjustment"}
              </button>

              <button
                type="button"
                onClick={handleReset}
                className="rounded-lg border border-slate-300 bg-white px-7 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Reset
              </button>
            </div>
          </form>
        </div>

        {/* History */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Adjustment History
              </h2>
              <p className="text-sm text-slate-500">
                All manual stock IN and OUT entries.
              </p>
            </div>

            <button
              type="button"
              onClick={refreshAdjustments}
              disabled={loading}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
            >
              {loading ? "Refreshing..." : "↻ Refresh"}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 border-b border-slate-100 p-5 sm:grid-cols-2 xl:grid-cols-6">
            <input
              type="search"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
              placeholder="Search product or remarks..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
            />
            <select value={companyFilter} onChange={(event) => { setCompanyFilter(event.target.value); setPage(1); }} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm">
              <option value="ALL">All Companies</option>
              {COMPANIES.map((company) => <option key={company.code} value={company.code}>{company.code}</option>)}
            </select>
            <select value={unitFilter} onChange={(event) => { setUnitFilter(event.target.value); setPage(1); }} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm">
              <option value="ALL">All Units</option>
              {UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
            </select>
            <select value={movementFilter} onChange={(event) => { setMovementFilter(event.target.value); setPage(1); }} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm">
              <option value="ALL">IN and OUT</option>
              <option value="IN">Stock IN</option>
              <option value="OUT">Stock OUT</option>
            </select>
            <input type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} aria-label="Adjustment date from" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            <input type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} aria-label="Adjustment date to" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-4">Date</th>
                  <th className="px-5 py-4">Company</th>
                  <th className="px-5 py-4">Product</th>
                  <th className="px-5 py-4">Type</th>
                  <th className="px-5 py-4 text-right">Quantity</th>
                  <th className="px-5 py-4">Unit</th>
                  <th className="px-5 py-4">Remarks</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan="7" className="px-5 py-10 text-center text-slate-500">
                      Loading adjustment history...
                    </td>
                  </tr>
                ) : adjustments.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-5 py-10 text-center text-slate-500">
                      No stock adjustments found.
                    </td>
                  </tr>
                ) : (
                  adjustments.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-5 py-4">
                        {formatDate(item.transaction_date)}
                      </td>
                      <td className="px-5 py-4 font-semibold text-slate-700">
                        {item.company_code}
                      </td>
                      <td className="px-5 py-4 font-medium text-slate-900">
                        {item.item_name}
                      </td>
                      <td className="px-5 py-4">
                        {item.transaction_type === "ADJUSTMENT_IN" ? (
                          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                            IN
                          </span>
                        ) : (
                          <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-red-700">
                            OUT
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-4 text-right font-bold tabular-nums">
                        {Number(item.quantity).toLocaleString("en-IN")}
                      </td>
                      <td className="px-5 py-4">{item.unit}</td>
                      <td className="max-w-xs px-5 py-4 text-slate-600">
                        {item.remarks || "-"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-600">{totalRecords} matching adjustments · Page {page} of {Math.max(totalPages, 1)}</p>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-slate-600">Rows
                <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="rounded-lg border border-slate-300 bg-white px-2 py-2">
                  {[20, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
              <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={loading || page <= 1} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-40">Previous</button>
              <span className="text-sm font-semibold text-slate-700">{page} / {Math.max(totalPages, 1)}</span>
              <button type="button" onClick={() => setPage((current) => Math.min(Math.max(totalPages, 1), current + 1))} disabled={loading || page >= totalPages} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
