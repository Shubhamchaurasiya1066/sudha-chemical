
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { monthlyClosingBucketKey } from "@/lib/monthly-closing-identity.mjs";

const MONTHS = [
  "January", "February", "March", "April",
  "May", "June", "July", "August",
  "September", "October", "November", "December",
];

function formatQty(value) {
  const number = Number(value || 0);

  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(number);
}

function formatMonth(year, month) {
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

export default function MonthlyClosingPage() {
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");

  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [locking, setLocking] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const isLocked = records.some((record) => record.isLocked);

  const loadRecords = useCallback(async () => {
    if (!year || !month) return;

    setLoading(true);
    setError("");
    setMessage("");

    try {
      const params = new URLSearchParams({ year, month });

      const response = await fetch(
        `/api/inventory/monthly-closing?${params.toString()}`,
        {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Unable to load monthly closing."
        );
      }

      setRecords(data.monthlyClosings || []);
    } catch (err) {
      setRecords([]);
      setError(err.message || "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      const now = new Date();
      setYear(String(now.getFullYear()));
      setMonth(String(now.getMonth() + 1));
    });

    return () => window.cancelAnimationFrame(frameId);
  }, []);

  useEffect(() => {
    if (!year || !month) return;

    const frameId = window.requestAnimationFrame(() => {
      loadRecords();
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [loadRecords, year, month]);

  async function handleGenerate() {
    if (generating || locking || loading) return;

    const selectedYear = Number(year);
    const selectedMonth = Number(month);

    if (
      !Number.isInteger(selectedYear) ||
      selectedYear < 2000 ||
      selectedYear > 2100 ||
      !Number.isInteger(selectedMonth) ||
      selectedMonth < 1 ||
      selectedMonth > 12
    ) {
      setError("Please select a valid year and month.");
      return;
    }

    if (isLocked) {
      setError(
        "This month is already locked. You cannot regenerate it."
      );
      return;
    }

    const confirmed = window.confirm(
      `Generate Monthly Closing for ${formatMonth(year, month)}?`
    );

    if (!confirmed) return;

    setGenerating(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch(
        "/api/inventory/monthly-closing",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "same-origin",
          body: JSON.stringify({
            year: selectedYear,
            month: selectedMonth,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Unable to generate closing."
        );
      }

      setRecords(data.monthlyClosings || []);

      setMessage(
        `Monthly Closing generated successfully. ${data.totalRecords} records created/updated.`
      );
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleLock() {
    if (locking || generating || loading) return;

    if (records.length === 0) {
      setError(
        "Please generate Monthly Closing before locking."
      );
      return;
    }

    async function handleUnlock() {
      if (locking || generating || loading) return;

      if (!isLocked) {
        setError("This month is already unlocked.");
        return;
      }

      const confirmed = window.confirm(
        `Are you sure you want to UNLOCK ${formatMonth(year, month)}?`
      );

      if (!confirmed) return;

      setLocking(true);
      setError("");
      setMessage("");

      try {
        const response = await fetch(
          "/api/inventory/monthly-closing",
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({
              year: Number(year),
              month: Number(month),
              action: "unlock",
            }),
          }
        );
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.error || "Unable to unlock monthly closing.");
        }
        await loadRecords();
        setMessage(`Monthly Closing for ${formatMonth(year, month)} has been unlocked.`);
      } catch (err) {
        setError(err.message || "Something went wrong.");
      } finally {
        setLocking(false);
      }
    }

    if (isLocked) {
      setError("This month is already locked.");
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to LOCK ${formatMonth(year, month)}? After locking, this month's closing cannot be regenerated.`
    );

    if (!confirmed) return;

    setLocking(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch(
        "/api/inventory/monthly-closing",
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "same-origin",
          body: JSON.stringify({
            year: Number(year),
            month: Number(month),
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Unable to lock monthly closing."
        );
      }

      await loadRecords();

      setMessage(
        `Monthly Closing for ${formatMonth(year, month)} has been locked successfully.`
      );
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setLocking(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-7">
      <div className="mx-auto max-w-[1600px] space-y-6">

        {/* Header */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="mb-2 text-sm font-medium text-slate-500">
              Inventory / Monthly Closing
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
              Monthly Inventory Closing
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              Generate, review and lock company-wise monthly stock records.
            </p>
          </div>

          <Link
            href="/inventory"
            className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-100"
          >
            ← Back to Inventory
          </Link>
        </div>

        {/* Month Selection */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4 md:items-end">

            <div>
              <label className="mb-2 block text-sm font-semibold text-slate-700">
                Select Month
              </label>

              <select
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              >
                {MONTHS.map((name, index) => (
                  <option key={name} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold text-slate-700">
                Select Year
              </label>

              <input
                type="number"
                min="2000"
                max="2100"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
            </div>

            <button
              type="button"
              onClick={loadRecords}
              disabled={loading || generating || locking || !year || !month}
              className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? "Loading..." : "↻ Refresh"}
            </button>

            <button
              type="button"
              onClick={handleGenerate}
              disabled={loading || generating || locking || isLocked || !year || !month}
              className="rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generating ? "Generating..." : "Generate Closing"}
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div>
              <p className="text-sm font-semibold text-slate-800">
                {year && month ? formatMonth(year, month) : "Loading month..."}
              </p>

              <p className="mt-1 text-xs text-slate-500">
                Review all quantities before locking this month.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {isLocked ? (
                <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                  ✓ LOCKED
                </span>
              ) : (
                <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700">
                  UNLOCKED
                </span>
              )}

              <button
                type="button"
                onClick={handleLock}
                disabled={
                  loading ||
                  generating ||
                  locking ||
                  records.length === 0 ||
                  isLocked
                }
                className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {locking ? "Locking..." : "Lock Monthly Closing"}
              </button>
              {isLocked && (
                <button
                  type="button"
                  onClick={handleUnlock}
                  disabled={loading || generating || locking}
                  className="rounded-xl border border-amber-300 bg-amber-50 px-5 py-2.5 text-sm font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {locking ? "Working..." : "Unlock Monthly Closing"}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Alerts */}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            {error}
          </div>
        )}

        {message && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
            {message}
          </div>
        )}

        {/* Summary */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">
              Total Product Records
            </p>

            <p className="mt-2 text-3xl font-bold text-slate-900">
              {records.length}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">
              Closing Status
            </p>

            <p className={`mt-2 text-xl font-bold ${isLocked ? "text-emerald-700" : "text-amber-600"}`}>
              {isLocked ? "Locked" : "Unlocked"}
            </p>
          </div>
        </div>

        {/* Closing Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-2 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Closing Register
              </h2>

              <p className="text-xs text-slate-500">
                Company, product and unit-wise closing details.
              </p>
            </div>

            <span className="text-sm font-semibold text-slate-500">
              {records.length} Records
            </span>
          </div>

          {loading ? (
            <div className="p-12 text-center text-sm text-slate-500">
              Loading monthly closing records...
            </div>
          ) : records.length === 0 ? (
            <div className="p-12 text-center">
              <div className="text-4xl">📦</div>

              <h3 className="mt-3 font-semibold text-slate-800">
                No Monthly Closing Found
              </h3>

              <p className="mt-1 text-sm text-slate-500">
                Select a month and click Generate Closing to create its records.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1500px] border-collapse text-left text-sm">
                <thead className="bg-slate-100 text-xs uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="whitespace-nowrap px-4 py-4">Company</th>
                    <th className="whitespace-nowrap px-4 py-4">Product</th>
                    <th className="px-4 py-4">Unit</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Opening</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Purchase</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Adjustment IN</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Dispatch</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Adjustment OUT</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Physical Closing</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Reserved</th>
                    <th className="whitespace-nowrap px-4 py-4 text-right">Available</th>
                    <th className="px-4 py-4">Status</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {records.map((record) => (
                    <tr
                      key={monthlyClosingBucketKey(record)}
                      className="transition hover:bg-slate-50"
                    >
                      <td className="whitespace-nowrap px-4 py-4">
                        <div className="font-bold text-slate-800">
                          {record.companyCode}
                        </div>

                        <div className="mt-1 text-xs text-slate-500">
                          {record.companyName}
                        </div>
                      </td>

                      <td className="px-4 py-4 font-semibold text-slate-800">
                        {record.itemName}
                      </td>

                      <td className="px-4 py-4 font-medium text-slate-600">
                        {record.unit}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums">
                        {formatQty(record.openingQty)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums text-emerald-700">
                        {formatQty(record.purchaseQty)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums text-emerald-700">
                        {formatQty(record.adjustmentInQty)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums text-red-600">
                        {formatQty(record.dispatchQty)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums text-red-600">
                        {formatQty(record.adjustmentOutQty)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right font-bold tabular-nums text-slate-900">
                        {formatQty(record.physicalClosingQty)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums text-amber-700">
                        {formatQty(record.reservedClosingQty)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right font-bold tabular-nums text-blue-700">
                        {formatQty(record.availableClosingQty)}
                      </td>

                      <td className="px-4 py-4">
                        {record.isLocked ? (
                          <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                            Locked
                          </span>
                        ) : (
                          <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700">
                            Open
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-xs leading-5 text-slate-500">
          Note: Physical Closing = Opening + Purchase + Adjustment IN
          − Dispatch − Adjustment OUT. Available = Physical Closing − Reserved.
          Stock quantities are displayed separately for each unit.
          L, KG, MT and BAG are never combined. Lock a month only after
          verifying all records.
        </p>
      </div>
    </div>
  );
}
