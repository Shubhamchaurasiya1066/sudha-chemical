
"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";

const API_BASE = "/api/freight-list";

const defaultTransporters = [
  "BDR Logistics",
  "SBT Logistics",
  "Renuchem International",
  "Sharda Logistics",
  "New Mahaveer Transport",
  "Maa durga Transport",
];

export default function FreightListPage() {
  const [freights, setFreights] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [verifyingId, setVerifyingId] = useState(null);
  const [notice, setNotice] = useState("");
  const [noticeType, setNoticeType] = useState("success");
  const [canManageFreights, setCanManageFreights] = useState(false);
  const [currentUserName, setCurrentUserName] = useState("");

  const [showTransporterDropdown, setShowTransporterDropdown] = useState(false);
  const transporterWrapperRef = useRef(null);
  const [showItemDropdown, setShowItemDropdown] = useState(false);
  const itemWrapperRef = useRef(null);

  // Admin naam bhi valid hai. Sirf blank naam par verification disabled hoga.
  const hasValidVerifierName = Boolean(currentUserName.trim());

  const [form, setForm] = useState({
    fromPlace: "",
    toPlace: "",
    ratePerTon: "",
    transporterName: "",
    itemName: "",
    contactNumber: "",
    alternateNumber: "",
    filledBy: "",
  });

  async function fetchFreights() {
    try {
      const res = await fetch(API_BASE, { cache: "no-store" });
      const json = await res.json();

      if (json.success && Array.isArray(json.data)) {
        setFreights(json.data);
        setCanManageFreights(json.canManage === true);
        setCurrentUserName(json.currentUserName || "");

        setForm((previous) => ({
          ...previous,
          filledBy: previous.filledBy || json.currentUserName || "",
        }));
      }
    } catch (err) {
      console.error("Fetch error:", err);
      showNotice("Freight list load nahi ho payi.", "error");
    }
  }

  useEffect(() => {
    fetchFreights();
  }, []);

  useEffect(() => {
    function handleClickOutside(event) {
      if (
        transporterWrapperRef.current &&
        !transporterWrapperRef.current.contains(event.target)
      ) {
        setShowTransporterDropdown(false);
      }

      if (
        itemWrapperRef.current &&
        !itemWrapperRef.current.contains(event.target)
      ) {
        setShowItemDropdown(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  function showNotice(msg, type = "success") {
    setNotice(msg);
    setNoticeType(type);
  }

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleSelectTransporter = (name) => {
    const existingFreight = freights.find(
      (f) => f.transporterName === name
    );

    if (existingFreight) {
      setForm((prev) => ({
        ...prev,
        transporterName: name,
        contactNumber: existingFreight.contactNumber || "",
        alternateNumber: existingFreight.alternateNumber || "",
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        transporterName: name,
      }));
    }

    setShowTransporterDropdown(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (
      !form.fromPlace ||
      !form.toPlace ||
      !form.ratePerTon ||
      !form.transporterName ||
      !form.itemName ||
      !form.filledBy.trim()
    ) {
      showNotice("Kripya sabhi zaroori fields bharein.", "error");
      return;
    }

    setLoading(true);

    try {
      if (editingId) {
        const res = await fetch(`${API_BASE}?id=${editingId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        });

        const json = await res.json();

        if (!res.ok || !json.success) {
          showNotice(json.message || "Update failed.", "error");
          return;
        }

        await fetchFreights();
        setEditingId(null);
        showNotice("Freight updated successfully!");
      } else {
        const res = await fetch(API_BASE, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        });

        const json = await res.json();

        if (!res.ok || !json.success) {
          showNotice(json.message || "Save failed.", "error");
          return;
        }

        await fetchFreights();
        showNotice("Freight added successfully!");
      }

      resetForm();
    } catch (err) {
      console.error(err);
      showNotice("Server error. Please try again.", "error");
    } finally {
      setLoading(false);
    }
  };

  const beginEdit = (item) => {
    setForm({
      fromPlace: item.fromPlace,
      toPlace: item.toPlace,
      ratePerTon: item.ratePerTon,
      transporterName: item.transporterName,
      itemName: item.itemName,
      contactNumber: item.contactNumber || "",
      alternateNumber: item.alternateNumber || "",
      filledBy: item.filledBy || "",
    });

    setEditingId(item.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    resetForm();
  };

  const resetForm = () => {
    setForm({
      fromPlace: "",
      toPlace: "",
      ratePerTon: "",
      transporterName: "",
      itemName: "",
      contactNumber: "",
      alternateNumber: "",
      filledBy: "",
    });
  };

  const handleDelete = async (item) => {
    if (
      !window.confirm(
        `Delete freight from ${item.fromPlace} to ${item.toPlace}?`
      )
    ) {
      return;
    }

    try {
      const res = await fetch(
        `${API_BASE}?id=${encodeURIComponent(item.id)}`,
        { method: "DELETE" }
      );

      const json = await res.json();

      if (!res.ok || !json.success) {
        showNotice(json.message || "Delete failed.", "error");
        return;
      }

      await fetchFreights();

      if (String(editingId) === String(item.id)) {
        handleCancelEdit();
      }

      showNotice("Freight deleted.");
    } catch (err) {
      console.error(err);
      showNotice("Server error. Please try again.", "error");
    }
  };

  const handleVerify = async (item) => {
    if (!hasValidVerifierName) {
      showNotice(
        "Verification blocked. User profile mein actual name available nahi hai.",
        "error"
      );
      return;
    }

    if (item.verifiedBy) {
      showNotice("Ye freight pehle se verified hai.", "error");
      return;
    }

    if (verifyingId !== null) return;

    setVerifyingId(item.id);

    try {
      const res = await fetch(
        `${API_BASE}?id=${encodeURIComponent(item.id)}&action=verify`,
        { method: "PATCH" }
      );

      const json = await res.json();

      if (!res.ok || !json.success) {
        showNotice(json.message || "Verification failed.", "error");
        await fetchFreights();
        return;
      }

      await fetchFreights();

      showNotice(
        `Freight successfully verified by ${
          json.data?.verifiedBy || currentUserName
        }.`
      );
    } catch (err) {
      console.error(err);
      showNotice("Server error. Please try again.", "error");
    } finally {
      setVerifyingId(null);
    }
  };

  const filteredFreights = freights.filter((item) => {
    const query = searchQuery.toLowerCase();

    const placeCombined =
      `${item.fromPlace} - ${item.toPlace}`.toLowerCase();

    return (
      placeCombined.includes(query) ||
      (item.transporterName || "").toLowerCase().includes(query) ||
      (item.itemName || "").toLowerCase().includes(query) ||
      (item.filledBy || "").toLowerCase().includes(query) ||
      (item.verifiedBy || "").toLowerCase().includes(query) ||
      (item.contactNumber || "").toLowerCase().includes(query) ||
      (item.alternateNumber || "").toLowerCase().includes(query)
    );
  });

  const allTransporterNames = Array.from(
    new Set([
      ...defaultTransporters,
      ...freights.map((f) => f.transporterName).filter(Boolean),
    ])
  );

  const filteredTransporterOptions = allTransporterNames.filter((t) =>
    t.toLowerCase().includes(form.transporterName.toLowerCase())
  );

  const allItemNames = Array.from(
    new Set(freights.map((f) => f.itemName).filter(Boolean))
  );

  const filteredItemOptions = allItemNames.filter((item) =>
    item.toLowerCase().includes(form.itemName.toLowerCase())
  );

  const inputClass =
    "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10";

  const labelClass = "mb-2 block text-sm font-semibold text-slate-700";

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-slate-950 text-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-5 py-6 sm:flex-row sm:items-center sm:justify-between lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-xl font-black">
              S
            </div>
            <div>
              <p className="text-lg font-bold tracking-wide">
                SUDHA CHEMICALS
              </p>
              <p className="text-xs text-slate-400">Freight List</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link
              href="/dashboard"
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold hover:bg-slate-900"
            >
              Home
            </Link>
            <Link
              href="/delivery-order"
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold hover:bg-slate-900"
            >
              Delivery Order
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-8">
          <h1 className="text-3xl font-black tracking-tight sm:text-4xl">
            Freight Management
          </h1>
          <p className="mt-2 text-slate-500">
            Naya freight add aur search karein. Admin User Management se
            selected staff ko edit/delete access diya ja sakta hai.
          </p>
        </div>

        {notice && (
          <div
            className={`mb-6 flex items-center justify-between rounded-xl border bg-white p-4 text-sm font-semibold ${
              noticeType === "error"
                ? "border-red-200 text-red-700"
                : "border-emerald-200 text-emerald-800"
            }`}
          >
            {notice}
            <button
              onClick={() => setNotice("")}
              className="text-xl"
              aria-label="Close notification"
            >
              ×
            </button>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          <section className="h-fit rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/60 lg:col-span-1">
            <h2 className="mb-5 flex items-center gap-2 text-lg font-black">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                {editingId ? "✏️" : "➕"}
              </span>
              {editingId ? "Edit Freight" : "Add Freight"}
            </h2>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className={labelClass}>Place (From - To)</label>
                <div className="flex items-center gap-2">
                  <input
                    name="fromPlace"
                    value={form.fromPlace}
                    onChange={handleChange}
                    placeholder="From (e.g. Gwalior)"
                    className={inputClass}
                  />
                  <span className="font-bold text-slate-400">-</span>
                  <input
                    name="toPlace"
                    value={form.toPlace}
                    onChange={handleChange}
                    placeholder="To (e.g. Jhagadia)"
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>Rate per Ton (₹)</label>
                <input
                  name="ratePerTon"
                  type="number"
                  value={form.ratePerTon}
                  onChange={handleChange}
                  placeholder="e.g. 2500"
                  className={inputClass}
                />
              </div>

              <div className="relative" ref={transporterWrapperRef}>
                <label className={labelClass}>Transporter Name</label>
                <input
                  name="transporterName"
                  value={form.transporterName}
                  onChange={handleChange}
                  onFocus={() => setShowTransporterDropdown(true)}
                  placeholder="Type or select transporter..."
                  className={inputClass}
                  autoComplete="off"
                />

                {showTransporterDropdown && (
                  <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                    {filteredTransporterOptions.length === 0 ? (
                      <div className="p-3 text-sm text-slate-400">
                        {form.transporterName
                          ? "No match found."
                          : "No transporters saved yet."}
                      </div>
                    ) : (
                      <ul className="py-1">
                        {filteredTransporterOptions.map((name) => (
                          <li
                            key={name}
                            onClick={() => handleSelectTransporter(name)}
                            className="cursor-pointer px-4 py-2 text-sm text-slate-700 hover:bg-emerald-50 hover:text-emerald-700"
                          >
                            {name}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="relative" ref={itemWrapperRef}>
                <label className={labelClass}>Item Name</label>
                <input
                  name="itemName"
                  value={form.itemName}
                  onChange={handleChange}
                  onFocus={() => setShowItemDropdown(true)}
                  placeholder="Type or select item name..."
                  className={inputClass}
                  autoComplete="off"
                />

                {showItemDropdown && (
                  <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                    {filteredItemOptions.length === 0 ? (
                      <div className="p-3 text-sm text-slate-400">
                        {form.itemName
                          ? "No saved items found. You can enter a new item."
                          : "Type a new item or select a saved item."}
                      </div>
                    ) : (
                      <ul className="py-1">
                        {filteredItemOptions.map((item) => (
                          <li
                            key={item}
                            onClick={() => {
                              setForm((previous) => ({
                                ...previous,
                                itemName: item,
                              }));
                              setShowItemDropdown(false);
                            }}
                            className="cursor-pointer px-4 py-2 text-sm text-slate-700 hover:bg-emerald-50 hover:text-emerald-700"
                          >
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className={labelClass}>Contact Number</label>
                <input
                  name="contactNumber"
                  type="tel"
                  value={form.contactNumber}
                  onChange={handleChange}
                  placeholder="e.g. 9876543210"
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass}>Alternate Number</label>
                <input
                  name="alternateNumber"
                  type="tel"
                  value={form.alternateNumber}
                  onChange={handleChange}
                  placeholder="e.g. 9123456789"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="freight-filled-by" className={labelClass}>
                  Freight Filled By
                </label>
                <input
                  id="freight-filled-by"
                  name="filledBy"
                  value={form.filledBy}
                  onChange={handleChange}
                  placeholder="Enter name"
                  className={inputClass}
                  readOnly={Boolean(currentUserName)}
                  required
                />
              </div>

              <div className="mt-2 flex gap-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {loading
                    ? "Saving..."
                    : editingId
                      ? "Update Freight"
                      : "Save Freight"}
                </button>

                {editingId && (
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="w-1/3 rounded-xl bg-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-300"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/60 lg:col-span-2">
            <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="flex items-center gap-2 text-lg font-black">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
                  📋
                </span>
                Freight List ({filteredFreights.length})
              </h2>

              <div className="relative w-full sm:w-72">
                <input
                  type="text"
                  placeholder="Search by Place, Transporter..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-4 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
                <span className="absolute left-3 top-2.5 text-slate-400">
                  🔍
                </span>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm text-slate-600">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Place (From - To)</th>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Rate / Ton</th>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Transporter</th>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Item Name</th>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Contact No.</th>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Alt. Number</th>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Freight Filled By</th>
                    <th className="whitespace-nowrap px-4 py-3 font-bold">Verified By</th>
                    {canManageFreights && (
                      <th className="whitespace-nowrap px-4 py-3 text-center font-bold">Actions</th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filteredFreights.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canManageFreights ? 9 : 8}
                        className="px-4 py-8 text-center text-slate-400"
                      >
                        Koi data nahi mila.
                      </td>
                    </tr>
                  ) : (
                    filteredFreights.map((item) => {
                      const isVerified = Boolean(
                        item.verifiedBy && item.verifiedBy.trim()
                      );

                      const isVerifying =
                        String(verifyingId) === String(item.id);

                      return (
                        <tr key={item.id} className="transition-colors hover:bg-slate-50">
                          <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-800">
                            {item.fromPlace} <span className="text-slate-400">→</span> {item.toPlace}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3 font-bold text-emerald-700">
                            ₹{item.ratePerTon}
                          </td>

                          <td className="px-4 py-3">{item.transporterName}</td>
                          <td className="px-4 py-3">{item.itemName}</td>

                          <td className="whitespace-nowrap px-4 py-3">{item.contactNumber || "-"}</td>
                          <td className="whitespace-nowrap px-4 py-3">{item.alternateNumber || "-"}</td>
                          <td className="whitespace-nowrap px-4 py-3">{item.filledBy || "-"}</td>

                          <td className="whitespace-nowrap px-4 py-3">
                            {isVerified ? (
                              <div>
                                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                  <span aria-label="Verified">✓</span>
                                  {item.verifiedBy}
                                </span>

                                {item.verifiedAt && (
                                  <p className="mt-1 text-xs text-slate-400">
                                    {new Date(item.verifiedAt).toLocaleString("en-IN")}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">Not Verified</span>
                            )}
                          </td>

                          {canManageFreights && (
                            <td className="px-4 py-3 text-center">
                              <div className="flex items-center justify-center gap-2">
                                {!isVerified && (
                                  <button
                                    onClick={() => handleVerify(item)}
                                    disabled={isVerifying || !hasValidVerifierName}
                                    title={
                                      !hasValidVerifierName
                                        ? "User profile name is required"
                                        : "Verify this freight"
                                    }
                                    className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    {isVerifying ? "Verifying..." : "Verify"}
                                  </button>
                                )}

                                <button
                                  onClick={() => beginEdit(item)}
                                  className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-600 hover:bg-blue-100"
                                >
                                  Edit
                                </button>

                                <button
                                  onClick={() => handleDelete(item)}
                                  className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-100"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {!hasValidVerifierName && canManageFreights && (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                Verification disabled: User profile name available nahi hai.
                Profile name update karwayein.
              </p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
