"use client";

import { useEffect, useMemo, useState } from "react";

function normalize(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export default function SmartProductSelector({ value = "", onChange, name = "itemName", label = "Product", required = false, disabled = false, className = "" }) {
  const [text, setText] = useState(value);
  const [selectedName, setSelectedName] = useState(value);
  const [products, setProducts] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/products?search=${encodeURIComponent(text)}&limit=50`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load products.");
        setProducts(data.products || []);
        setCanManage(data.canManage === true);
      } catch (fetchError) {
        if (fetchError.name !== "AbortError") setError(fetchError.message || "Unable to load products.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  // The query is intentionally keyed only by typed text; callbacks and the
  // selected value change on each parent render and must not restart requests.
  }, [text]);

  const exactProduct = useMemo(() => products.find((product) => normalize(product.canonicalName) === normalize(text)
    || (product.aliases || []).some((alias) => normalize(alias) === normalize(text))), [products, text]);

  function selectProduct(product) {
    setText(product.canonicalName);
    setSelectedName(product.canonicalName);
    setError("");
    setOpen(false);
    onChange?.(product.canonicalName, product);
  }

  async function addProduct() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canonicalName: text }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to create product.");
      setProducts((current) => [data.product, ...current.filter((item) => item.id !== data.product.id)]);
      selectProduct(data.product);
    } catch (createError) {
      setError(createError.message || "Unable to create product.");
    } finally {
      setSaving(false);
    }
  }

  const matches = products.filter((product) => product.isActive);
  return (
    <div className={`relative ${className}`}>
      {label && <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label}{required ? " *" : ""}</label>}
      <input type="hidden" name={name} value={selectedName || ""} />
      <input
        type="text"
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          setSelectedName("");
          setOpen(true);
          setError("");
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        placeholder="Search products"
        autoComplete="off"
        required={required && !selectedName}
        disabled={disabled || saving}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500"
      />
      {open && !disabled && (loading || matches.length > 0 || (normalize(text) && !exactProduct && canManage)) && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-xl">
          {matches.map((product) => (
            <button type="button" key={product.id} onMouseDown={(event) => event.preventDefault()} onClick={() => selectProduct(product)} className="block w-full rounded-md px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">
              {product.canonicalName}{product.aliases?.length ? <span className="ml-2 text-xs text-slate-400">Alias: {product.aliases.slice(0, 2).join(", ")}</span> : null}
            </button>
          ))}
          {loading && <p className="px-3 py-2 text-xs text-slate-500">Searching…</p>}
          {!loading && !exactProduct && normalize(text) && canManage && (
            <button type="button" disabled={saving} onMouseDown={(event) => event.preventDefault()} onClick={addProduct} className="block w-full rounded-md px-3 py-2 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50">
              {saving ? "Adding product…" : `Add New Product: ${text.trim().replace(/\s+/g, " ")}`}
            </button>
          )}
          {!loading && !matches.length && !canManage && <p className="px-3 py-2 text-xs text-slate-500">No active matching product. Ask an Admin to add it.</p>}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
