
"use client";

import { useEffect, useState } from "react";
import SmartProductSelector from "@/components/SmartProductSelector";

const API_URL = "/api/inventory/opening-balances";

const UNITS = ["L", "KG", "MT", "BAG"];

const COMPANY_NAMES = {
  SCC: "SUDHA CHEMICAL COMPANY",
  SCP: "SUDHA CORE CHEMICAL PRIVATE LIMITED",
  NAG: "M/S NIRMAL AGENCIES (GWALIOR)",
  NAB: "M/S NIRMAL AGENCIES (BILASPUR)",
};

function getToday() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const EMPTY_FORM = {
  companyCode: "SCC",
  itemName: "",
  productId: "",
  unit: "MT",
  quantity: "",
  openingDate: getToday(),
};

function formatDate(value) {
  if (!value) return "—";
  return String(value).slice(0, 10).split("-").reverse().join("-");
}

function formatQuantity(value) {
  return Number(value || 0).toLocaleString("en-IN", {
    maximumFractionDigits: 3,
  });
}

export default function OpeningBalancesPage() {
  const [form, setForm] = useState(EMPTY_FORM);
  const [companies, setCompanies] = useState([]);
  const [openingBalances, setOpeningBalances] = useState([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const [search, setSearch] = useState("");
  const [companyFilter, setCompanyFilter] = useState("ALL");
  const [unitFilter, setUnitFilter] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalRecords, setTotalRecords] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);

  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("success");

  const showMessage = (text, type = "success") => {
    setMessage(text);
    setMessageType(type);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  useEffect(() => {
    const controller = new AbortController();
    async function loadBalances() {
      setLoading(true);
      try {
        const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
        if (search.trim()) params.set("search", search.trim());
        if (companyFilter !== "ALL") params.set("companyCode", companyFilter);
        if (unitFilter !== "ALL") params.set("unit", unitFilter);
        if (dateFrom) params.set("dateFrom", dateFrom);
        if (dateTo) params.set("dateTo", dateTo);
        const response = await fetch(`${API_URL}?${params}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || "Unable to load opening balances.");
        setOpeningBalances(data.openingBalances || []);
        setCompanies(data.companies || []);
        setTotalRecords(Number(data.pagination?.totalRecords) || 0);
        setTotalPages(Number(data.pagination?.totalPages) || 0);
        if (data.pagination?.page && data.pagination.page !== page) setPage(data.pagination.page);
      } catch (error) {
        if (error.name !== "AbortError") showMessage(error.message || "Something went wrong.", "error");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadBalances();
    return () => controller.abort();
  }, [page, pageSize, search, companyFilter, unitFilter, dateFrom, dateTo, refreshKey]);

  const filteredBalances = openingBalances;
  const totalEntries = totalRecords;

  function refreshBalances() {
    setRefreshKey((value) => value + 1);
  }

  function updateField(field, value) {
    setForm((previous) => ({
      ...previous,
      [field]: value,
    }));
  }

  function resetForm() {
    setForm({
      ...EMPTY_FORM,
      openingDate: getToday(),
    });
    setEditingId(null);
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (!form.itemName.trim()) {
      showMessage("Please enter a product name.", "error");
      return;
    }

    if (
      form.quantity === "" ||
      !Number.isFinite(Number(form.quantity)) ||
      Number(form.quantity) < 0
    ) {
      showMessage("Please enter a valid opening quantity.", "error");
      return;
    }

    if (!form.openingDate) {
      showMessage("Please select an opening date.", "error");
      return;
    }

    setSaving(true);
    setMessage("");

    try {
      const payload = {
        ...form,
        id: editingId,
        itemName: form.itemName.trim(),
        quantity: Number(form.quantity),
      };

      const response = await fetch(API_URL, {
        method: editingId ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to save opening balance.");
      }

      showMessage(
        data.message ||
          (editingId
            ? "Opening balance updated successfully."
            : "Opening balance added successfully.")
      );

      resetForm();
      refreshBalances();
    } catch (error) {
      showMessage(error.message || "Unable to save entry.", "error");
    } finally {
      setSaving(false);
    }
  }

  function handleEdit(row) {
    setForm({
      companyCode: row.companyCode,
      itemName: row.itemName,
      productId: row.productId || "",
      unit: row.unit,
      quantity: String(row.quantity),
      openingDate: String(row.openingDate).slice(0, 10),
    });

    setEditingId(row.id);
    setMessage("");

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleDelete(row) {
    const confirmed = window.confirm(
      `Delete opening balance for ${row.itemName} (${row.companyCode})?`
    );

    if (!confirmed) return;

    try {
      const response = await fetch(
        `${API_URL}?id=${encodeURIComponent(row.id)}`,
        { method: "DELETE" }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to delete opening balance.");
      }

      if (String(editingId) === String(row.id)) {
        resetForm();
      }

      showMessage(data.message || "Opening balance deleted successfully.");
      refreshBalances();
    } catch (error) {
      showMessage(error.message || "Unable to delete entry.", "error");
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 p-4 md:p-7">
      <div className="mx-auto max-w-[1500px] space-y-6">

        {/* Header */}
        <div className="flex flex-col justify-between gap-4 rounded-2xl bg-slate-950 p-6 text-white shadow-xl md:flex-row md:items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-400">
              Inventory Management
            </p>
            <h1 className="mt-2 text-2xl font-bold md:text-3xl">
              Opening Balance
            </h1>
            <p className="mt-2 text-sm text-slate-300">
              Manage company-wise opening stock entries.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href="/inventory"
              className="rounded-xl border border-slate-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              View Inventory
            </a>

            <button
              type="button"
              onClick={refreshBalances}
              disabled={loading}
              className="rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {loading ? "Refreshing..." : "↻ Refresh"}
            </button>
          </div>
        </div>

        {/* Message */}
        {message && (
          <div
            className={`rounded-xl border p-4 text-sm font-medium ${
              messageType === "error"
                ? "border-red-200 bg-red-50 text-red-700"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {message}
          </div>
        )}

        {/* Summary */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">
              Total Opening Entries
            </p>
            <p className="mt-2 text-3xl font-bold text-slate-900">
              {totalEntries}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">
              Available Companies
            </p>
            <p className="mt-2 text-3xl font-bold text-slate-900">
              {companies.length}
            </p>
          </div>
        </div>

        {/* Form */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 md:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {editingId ? "Edit Opening Balance" : "Add Opening Balance"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Enter the initial stock for a company, product and unit.
                </p>
              </div>

              {editingId && (
                <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
                  Editing Entry #{editingId}
                </span>
              )}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5 p-5 md:p-6">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">

              {/* Company */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Company <span className="text-red-500">*</span>
                </label>

                <select
                  value={form.companyCode}
                  onChange={(e) =>
                    updateField("companyCode", e.target.value)
                  }
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
                >
                  {companies.map((company) => (
                    <option key={company.code} value={company.code}>
                      {company.code} - {company.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Product */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Product Name <span className="text-red-500">*</span>
                </label>

                <SmartProductSelector key={form.itemName} name="itemName" label="" required value={form.itemName}
                  onChange={(itemName, product) => setForm((previous) => ({
                    ...previous,
                    itemName,
                    productId: product?.id || "",
                  }))} />
              </div>

              {/* Unit */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Unit <span className="text-red-500">*</span>
                </label>

                <select
                  value={form.unit}
                  onChange={(e) => updateField("unit", e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
                >
                  {UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </div>

              {/* Quantity */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Opening Quantity <span className="text-red-500">*</span>
                </label>

                <input
                  type="number"
                  min="0"
                  step="0.001"
                  value={form.quantity}
                  onChange={(e) => updateField("quantity", e.target.value)}
                  placeholder="Enter quantity"
                  required
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
                />
              </div>

              {/* Date */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">
                  Opening Date <span className="text-red-500">*</span>
                </label>

                <input
                  type="date"
                  value={form.openingDate}
                  onChange={(e) =>
                    updateField("openingDate", e.target.value)
                  }
                  required
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-5">
              <button
                type="submit"
                disabled={saving || loading}
                className="rounded-xl bg-slate-950 px-6 py-3 text-sm font-bold text-white shadow-md transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving
                  ? "Saving..."
                  : editingId
                    ? "Update Opening Balance"
                    : "Save Opening Balance"}
              </button>

              <button
                type="button"
                onClick={resetForm}
                disabled={saving}
                className="rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                {editingId ? "Cancel Edit" : "Reset"}
              </button>
            </div>
          </form>
        </section>

        {/* Register */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-5 md:px-6">
            <h2 className="text-lg font-bold text-slate-900">
              Opening Balance Register
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              View and manage all saved opening stock entries.
            </p>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <input
                type="search"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search product or company..."
                className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />

              <select
                value={companyFilter}
                onChange={(e) => { setCompanyFilter(e.target.value); setPage(1); }}
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              >
                <option value="ALL">All Companies</option>
                {companies.map((company) => (
                  <option key={company.code} value={company.code}>
                    {company.code} - {company.name}
                  </option>
                ))}
              </select>

              <select
                value={unitFilter}
                onChange={(e) => { setUnitFilter(e.target.value); setPage(1); }}
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
                aria-label="Filter by unit"
              >
                <option value="ALL">All Units</option>
                {UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
              </select>

              <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} aria-label="Opening date from" className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100" />
              <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} aria-label="Opening date to" className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100" />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-950 text-xs uppercase tracking-wider text-slate-200">
                <tr>
                  <th className="px-5 py-4">#</th>
                  <th className="px-5 py-4">Company</th>
                  <th className="px-5 py-4">Product</th>
                  <th className="px-5 py-4">Unit</th>
                  <th className="px-5 py-4 text-right">Opening Qty</th>
                  <th className="px-5 py-4">Opening Date</th>
                  <th className="px-5 py-4 text-center">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td
                      colSpan="7"
                      className="px-5 py-12 text-center text-slate-500"
                    >
                      Loading opening balances...
                    </td>
                  </tr>
                ) : filteredBalances.length === 0 ? (
                  <tr>
                    <td
                      colSpan="7"
                      className="px-5 py-12 text-center text-slate-500"
                    >
                      No opening balance entries found.
                    </td>
                  </tr>
                ) : (
                  filteredBalances.map((row, index) => (
                    <tr
                      key={row.id}
                      className="transition hover:bg-slate-50"
                    >
                      <td className="px-5 py-4 font-medium text-slate-500">
                        {(page - 1) * pageSize + index + 1}
                      </td>

                      <td className="px-5 py-4">
                        <span className="rounded-lg bg-cyan-50 px-2.5 py-1 font-bold text-cyan-800">
                          {row.companyCode}
                        </span>
                        <p className="mt-1 max-w-[220px] text-xs text-slate-500">
                          {row.companyName ||
                            COMPANY_NAMES[row.companyCode] ||
                            row.companyCode}
                        </p>
                      </td>

                      <td className="px-5 py-4 font-semibold text-slate-900">
                        {row.itemName}
                      </td>

                      <td className="px-5 py-4 text-slate-600">
                        {row.unit}
                      </td>

                      <td className="px-5 py-4 text-right font-bold tabular-nums text-slate-900">
                        {formatQuantity(row.quantity)}
                      </td>

                      <td className="px-5 py-4 text-slate-600">
                        {formatDate(row.openingDate)}
                      </td>

                      <td className="px-5 py-4">
                        <div className="flex justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleEdit(row)}
                            className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 transition hover:bg-blue-100"
                          >
                            Edit
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDelete(row)}
                            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 transition hover:bg-red-100"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-600">
              {totalRecords} matching entries · Page {page} of {Math.max(totalPages, 1)}
            </p>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-slate-600">
                Rows
                <select
                  value={pageSize}
                  onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-2"
                >
                  {[20, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
              <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={loading || page <= 1} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-40">Previous</button>
              <span className="text-sm font-semibold text-slate-700">{page} / {Math.max(totalPages, 1)}</span>
              <button type="button" onClick={() => setPage((current) => Math.min(Math.max(totalPages, 1), current + 1))} disabled={loading || page >= totalPages} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-40">Next</button>
            </div>
          </div>
        </section>

        {/* Note */}
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>Important:</strong> Opening Balance entries directly affect
          Physical Stock in Inventory. Do not enter the same opening stock
          more than once. CAN and CARBO units are not supported in this module.
        </div>
      </div>
    </main>
  );
}
