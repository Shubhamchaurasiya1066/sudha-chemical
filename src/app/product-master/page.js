"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

export default function ProductMasterPage() {
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [canCreate, setCanCreate] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [canonicalName, setCanonicalName] = useState("");
  const [hsnCode, setHsnCode] = useState("");
  const [aliasText, setAliasText] = useState("");
  const [selected, setSelected] = useState(null);

  const loadProducts = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/products?search=${encodeURIComponent(search)}&includeInactive=true&limit=100`,
        { credentials: "same-origin", cache: "no-store", signal }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load products.");
      setProducts(data.products || []);
      setCanManage(data.canManage === true);
      setCanCreate(data.canCreate === true);
    } catch (loadError) {
      if (loadError.name !== "AbortError") setError(loadError.message || "Unable to load products.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => loadProducts(controller.signal), 180);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [loadProducts]);

  async function createProduct(event) {
    event.preventDefault();
    if (!canCreate) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/products", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canonicalName, hsnCode }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to create product.");
      setCanonicalName("");
      setHsnCode("");
      setMessage(data.existing ? "Product already exists." : "Product created.");
      await loadProducts(new AbortController().signal);
    } catch (saveError) {
      setError(saveError.message || "Unable to create product.");
    } finally {
      setSaving(false);
    }
  }

  async function updateProduct(product, patch) {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/products/${product.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update product.");
      setMessage("Product updated.");
      await loadProducts(new AbortController().signal);
    } catch (saveError) {
      setError(saveError.message || "Unable to update product.");
    } finally {
      setSaving(false);
    }
  }

  async function addAlias(event) {
    event.preventDefault();
    if (!selected || !canManage) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/products/${selected.id}/aliases`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aliasText }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to add alias.");
      setAliasText("");
      setMessage("Alias added.");
      await loadProducts(new AbortController().signal);
    } catch (saveError) {
      setError(saveError.message || "Unable to add alias.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-500">ERP / Product Master</p>
            <h1 className="mt-1 text-3xl font-bold text-slate-900">Product Master</h1>
          </div>
          <Link href="/dashboard" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">
            Back to Dashboard
          </Link>
        </div>

        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{message}</p>}

        {canCreate && (
          <form onSubmit={createProduct} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-bold text-slate-900">Create Product</h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
              <input
                value={canonicalName}
                onChange={(event) => setCanonicalName(event.target.value)}
                required
                maxLength={200}
                placeholder="Canonical product name"
                className="min-w-0 w-full rounded-xl border border-slate-300 px-4 py-3"
              />
              <input
                value={hsnCode}
                onChange={(event) => setHsnCode(event.target.value)}
                inputMode="numeric"
                pattern="[0-9]{4,8}"
                maxLength={8}
                placeholder="HSN Code"
                className="min-w-0 w-full rounded-xl border border-slate-300 px-4 py-3"
              />
              <button disabled={saving} className="rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white disabled:opacity-50">
                Create
              </button>
            </div>
          </form>
        )}

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="font-bold text-slate-900">Products</h2>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search product or alias"
              className="w-full rounded-xl border border-slate-300 px-4 py-2 sm:max-w-sm"
            />
          </div>

          {loading ? (
            <p className="py-10 text-center text-sm text-slate-500">Loading products...</p>
          ) : products.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">No products found.</p>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr><th className="px-3 py-3">Product</th><th className="px-3 py-3">HSN Code</th><th className="px-3 py-3">Aliases</th><th className="px-3 py-3">Status</th>{canManage && <th className="px-3 py-3">Actions</th>}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((product) => (
                    <tr key={product.id}>
                      <td className="px-3 py-4 font-semibold text-slate-800">{product.canonicalName}</td>
                      <td className="px-3 py-4 text-slate-700">{product.hsnCode || "—"}</td>
                      <td className="px-3 py-4 text-slate-600">{product.aliases?.join(", ") || "—"}</td>
                      <td className="px-3 py-4"><span className={product.isActive ? "text-emerald-700" : "text-slate-500"}>{product.isActive ? "Active" : "Inactive"}</span></td>
                      {canManage && (
                        <td className="px-3 py-4">
                          <div className="flex flex-wrap gap-2">
                            <button onClick={() => setSelected(product)} className="rounded-lg border border-slate-300 px-3 py-1.5">Alias</button>
                            <button onClick={() => {
                              const code = window.prompt("Enter HSN code", product.hsnCode || "");
                              if (code !== null) updateProduct(product, { hsnCode: code });
                            }} className="rounded-lg border border-slate-300 px-3 py-1.5">HSN</button>
                            <button onClick={() => {
                              const name = window.prompt("Rename product", product.canonicalName);
                              if (name && name !== product.canonicalName) updateProduct(product, { canonicalName: name });
                            }} className="rounded-lg border border-slate-300 px-3 py-1.5">Rename</button>
                            <button onClick={() => updateProduct(product, { isActive: !product.isActive })} className="rounded-lg border border-slate-300 px-3 py-1.5">{product.isActive ? "Deactivate" : "Activate"}</button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {selected && canManage && (
          <form onSubmit={addAlias} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-bold text-slate-900">Add alias for {selected.canonicalName}</h2>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <input value={aliasText} onChange={(event) => setAliasText(event.target.value)} required maxLength={200} placeholder="Alias name" className="flex-1 rounded-xl border border-slate-300 px-4 py-3" />
              <button disabled={saving} className="rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white disabled:opacity-50">Add Alias</button>
              <button type="button" onClick={() => setSelected(null)} className="rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-700">Cancel</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}