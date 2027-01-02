"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SmartProductSelector from "@/components/SmartProductSelector";

const COMPANIES = [
  { code: "SCC", name: "SUDHA CHEMICAL COMPANY" },
  { code: "SCP", name: "SUDHA CORE CHEMICAL PRIVATE LIMITED" },
  { code: "NAG", name: "M/S NIRMAL AGENCIES (GWALIOR)" },
  { code: "NAB", name: "M/S NIRMAL AGENCIES (BILASPUR)" },
];

const LOCATION_OPTIONS = ["Gwalior Warehouse", "Indore Warehouse"];

const GST_OPTIONS = ["0", "5", "12", "18", "28"];

const PAYMENT_TERM_OPTIONS = [
  "Advance Payment",
  "Cash on Delivery",
  "2-3 Days",
  "7-10 Days",
  "15 Days",
  "30 Days",
  "45 Days",
  "60 Days",
  "90 Days",
];

const INVENTORY_UNITS = ["L", "KG", "MT", "BAG"];

const initialForm = {
  companyCode: "",
  salesOrderId: "",
  date: new Date().toISOString().slice(0, 10),
  godownLocation: "",
  customerName: "",
  place: "",
  itemName: "",
  productId: "",
  rate: "",
  gst: "18",
  qty: "",
  qtyUnit: "KG",
  transportName: "",
  freight: "",
  paymentTerms: "",
  invoiceNumber: "",
  formFilledBy: "",
};

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10";

const labelClass = "mb-2 block text-sm font-semibold text-slate-700";
const PENDING_DISPATCH_REQUEST_STORAGE_KEY = "sudha.dispatch.pending-create.v1";
const DISPATCH_REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function hashDispatchPayload(serializedPayload) {
  const bytes = new TextEncoder().encode(serializedPayload);
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function createDispatchRequestId() {
  if (window.crypto.randomUUID) return window.crypto.randomUUID();
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export default function DispatchOrderPage() {
  const router = useRouter();

  const [form, setForm] = useState(initialForm);
  const [errors, setErrors] = useState({});
  const [orders, setOrders] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalRecords, setTotalRecords] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [linkedSale, setLinkedSale] = useState(null);
  const [salesOrders, setSalesOrders] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [currentUserName, setCurrentUserName] = useState("");
  const ordersRequestRef = useRef(null);
  const createSubmissionInFlightRef = useRef(false);
  const pendingCreateRequestRef = useRef(null);

  const fetchOrders = useCallback(async () => {
    ordersRequestRef.current?.abort();
    const controller = new AbortController();
    ordersRequestRef.current = controller;
    setIsReady(false);

    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      const res = await fetch(`/api/dispatch-order?${params}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await res.json();

      if (!res.ok || !data.success || !Array.isArray(data.orders)) {
        throw new Error(data.message || "Unable to load dispatch orders.");
      }
      const metadata = data.pagination || {};
      setOrders(data.orders);
      setCurrentUserName(data.currentUserName || "");
      setTotalRecords(Number(metadata.totalRecords) || 0);
      setTotalPages(Number(metadata.totalPages) || 0);
      if (metadata.page && metadata.page !== page) setPage(metadata.page);
    } catch (err) {
      if (err.name !== "AbortError") {
        console.error("Failed to fetch dispatch orders", err);
      }
    } finally {
      if (!controller.signal.aborted) setIsReady(true);
    }
  }, [page, pageSize]);

  useEffect(() => {
// eslint-disable-next-line react-hooks/set-state-in-effect -- This effect intentionally synchronizes state with an external source or route change.
    fetchOrders();
    return () => ordersRequestRef.current?.abort();
  }, [fetchOrders]);

  useEffect(() => {
    const salesOrderId = new URLSearchParams(
      window.location.search
    ).get("salesOrderId");

    loadLinkedSale(salesOrderId);
  }, []);

  async function loadLinkedSale(salesOrderId, prefill = true) {
    try {
      const salesOrderQuery = salesOrderId ? `?id=${encodeURIComponent(salesOrderId)}` : "?dispatchOptions=1";
      const res = await fetch(`/api/sales-orders${salesOrderQuery}`);
      const data = await res.json();

      if (!res.ok || !Array.isArray(data.orders)) {
        throw new Error(
          data.error || data.message || "Unable to load Sales Orders."
        );
      }

      const list = Array.isArray(data.orders) ? data.orders : [];
      setSalesOrders(list);

      if (!salesOrderId) return;

      const sale = list.find(
        (order) => String(order.id) === String(salesOrderId)
      );

      if (!sale) {
        throw new Error("Sales order not found.");
      }

      if (!sale.companyCode) {
        throw new Error(
          "Is Sales Order ki Company assign nahi hai. Pehle Sales Order update karein."
        );
      }

      setLinkedSale(sale);

      if (prefill) {
        setForm((previous) => ({
          ...previous,
          companyCode: sale.companyCode,
          salesOrderId: sale.id,
          customerName: sale.customerName || "",
          place: sale.place || "",
          itemName: sale.itemName || "",
          productId: sale.productId || "",
          rate: sale.rate ?? "",
          gst: sale.gstExtra === false ? "0" : "18",
          qty: sale.remainingQty ?? "",
          qtyUnit: sale.qtyUnit || "KG",
          freight: sale.freight ?? "",
          paymentTerms: sale.paymentTerms || "",
        }));
      }
    } catch (error) {
      alert(error.message || "Unable to load linked sales order.");
    }
  }

  function updateField(e) {
    const { name, value } = e.target;

    setForm((prev) => ({
      ...prev,
      [name]: value,
    }));

    setErrors((prev) => ({
      ...prev,
      [name]: "",
    }));
  }

  function handleSalesOrderChange(salesOrderId) {
    if (!salesOrderId) {
      setLinkedSale(null);

      setForm((previous) => ({
        ...previous,
        companyCode: "",
        salesOrderId: "",
        customerName: "",
        place: "",
        itemName: "",
        rate: "",
        qty: "",
        qtyUnit: "KG",
        freight: "",
        paymentTerms: "",
      }));

      setErrors({});
      return;
    }

    loadLinkedSale(salesOrderId);
  }

  function validate() {
    const next = {};

    if (!form.date) {
      next.date = "Date is required.";
    }

    if (!form.salesOrderId && !form.companyCode) {
      next.companyCode = "Please select a company.";
    }

    if (
      !form.salesOrderId &&
      !COMPANIES.some((company) => company.code === form.companyCode)
    ) {
      next.companyCode = "Please select a valid company.";
    }

    if (!form.customerName.trim()) {
      next.customerName = "Customer Name is required.";
    }

    if (!form.place.trim()) {
      next.place = "Place is required.";
    }

    if (!form.itemName) {
      next.itemName = "Item is required.";
    }

    if (!form.rate || !Number.isFinite(Number(form.rate)) || Number(form.rate) <= 0) {
      next.rate = "Enter a valid rate.";
    }

    if (!form.qty || !Number.isFinite(Number(form.qty)) || Number(form.qty) <= 0) {
      next.qty = "Enter a valid quantity.";
    }

    if (linkedSale) {
      const currentDispatchQty = editingId
        ? Number(
            orders.find(
              (order) => String(order.id) === String(editingId)
            )?.qty || 0
          )
        : 0;

      const allowedQty =
        Number(linkedSale.remainingQty || 0) + currentDispatchQty;

      if (Number(form.qty) > allowedQty) {
        next.qty = `Only ${allowedQty} ${linkedSale.qtyUnit} is available for this dispatch.`;
      }
    }

    if (!form.transportName.trim()) {
      next.transportName = "Transport Name is required.";
    }

    if (
      form.freight !== "" &&
      (!Number.isFinite(Number(form.freight)) ||
        Number(form.freight) < 0)
    ) {
      next.freight = "Enter a valid non-negative freight amount.";
    }

    if (!GST_OPTIONS.includes(String(form.gst))) {
      next.gst = "Please select a valid GST rate.";
    }

    return next;
  }

  async function saveOrder() {
    const isCreate = !editingId;
    if (isCreate && createSubmissionInFlightRef.current) return;
    if (isCreate) createSubmissionInFlightRef.current = true;
    setIsSaving(true);

    const baseAmount = Number(form.qty) * Number(form.rate);
    const gstAmount = (baseAmount * Number(form.gst)) / 100;
    const totalAmount =
      baseAmount + gstAmount + (Number(form.freight) || 0);

    const payload = {
      ...form,
      companyCode: linkedSale
        ? linkedSale.companyCode
        : form.companyCode,
      totalAmount,
    };

    try {
      const serializedPayload = JSON.stringify(payload);
      let idempotencyKey = null;
      if (isCreate) {
        const payloadHash = await hashDispatchPayload(serializedPayload);
        let pending = pendingCreateRequestRef.current;
        if (!pending) {
          try {
            pending = JSON.parse(
              window.sessionStorage.getItem(PENDING_DISPATCH_REQUEST_STORAGE_KEY) || "null"
            );
          } catch {
            pending = null;
          }
        }
        if (!pending || pending.payloadHash !== payloadHash || !DISPATCH_REQUEST_ID_PATTERN.test(pending.requestId || "")) {
          pending = { requestId: createDispatchRequestId(), payloadHash };
        }
        pendingCreateRequestRef.current = pending;
        idempotencyKey = pending.requestId;
        try {
          window.sessionStorage.setItem(
            PENDING_DISPATCH_REQUEST_STORAGE_KEY,
            JSON.stringify(pending)
          );
        } catch {
          // The in-memory key remains stable for retries during this page session.
        }
      }

      let res;

      if (editingId) {
        payload.id = editingId;

        res = await fetch("/api/dispatch-order", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
      } else {
        res = await fetch("/api/dispatch-order", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body: serializedPayload,
        });
      }

      const data = await res.json();

      if (res.ok && data.success) {
        if (isCreate) {
          pendingCreateRequestRef.current = null;
          try {
            window.sessionStorage.removeItem(PENDING_DISPATCH_REQUEST_STORAGE_KEY);
          } catch {
            // Session storage may be unavailable; the in-memory pending key is cleared.
          }
        }
        await fetchOrders();

        const returnToSale = Boolean(form.salesOrderId) && !editingId;

        setForm(initialForm);
        setLinkedSale(null);
        setEditingId(null);
        setErrors({});

        alert("Order saved successfully!");

        if (returnToSale) {
          router.push("/sales-orders");
        }
      } else {
        alert("Failed to save: " + (data.message || "Unknown error"));
      }
    } catch (err) {
      console.error(err);
      alert("Network error while saving order.");
    } finally {
      if (isCreate) createSubmissionInFlightRef.current = false;
      setIsSaving(false);
    }
  }

  async function generatePDF(orderData) {
    setIsDownloading(true);

    try {
      const html2pdf = (await import("html2pdf.js")).default;

      const baseAmount = Number(orderData.qty) * Number(orderData.rate);
      const gstAmount = (baseAmount * Number(orderData.gst)) / 100;
      const freightAmount = Number(orderData.freight) || 0;
      const totalAmount = baseAmount + gstAmount + freightAmount;

      const htmlContent = `
        <div style="font-family: 'Times New Roman', Times, serif; padding: 15mm; color: #000; background: #fff; width: 210mm; box-sizing: border-box;">
          <div style="text-align: center; border-bottom: 2px solid #0f766e; padding-bottom: 10px; margin-bottom: 20px;">
            <h1 style="margin: 0; font-size: 24px; color: #0f766e; text-transform: uppercase;">SUDHA CHEMICALS</h1>
            <p style="margin: 5px 0 0 0; font-size: 14px; font-weight: bold;">Dispatch Order / Delivery Challan</p>
          </div>

          <div style="text-align: center; font-size: 18px; font-weight: bold; margin: 20px 0; text-decoration: underline;">DISPATCH ORDER</div>

          <div style="display: flex; justify-content: space-between; margin-bottom: 25px;">
            <div style="width: 48%;">
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Customer Name:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${escapeHtml(orderData.customerName)}</div></div>
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Place:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${escapeHtml(orderData.place)}</div></div>
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Location:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${escapeHtml(orderData.godownLocation || "-")}</div></div>
            </div>
            <div style="width: 48%;">
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Date:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${formatDate(orderData.date)}</div></div>
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Transport:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${escapeHtml(orderData.transportName)}</div></div>
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Invoice No.:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${escapeHtml(orderData.invoiceNumber || "-")}</div></div>
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Payment Terms:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${escapeHtml(orderData.paymentTerms || "-")}</div></div>
              <div style="display: flex; margin-bottom: 8px;"><div style="font-weight: bold; width: 120px;">Form Filled By:</div><div style="flex: 1; border-bottom: 1px dotted #ccc; padding-left: 5px;">${escapeHtml(orderData.formFilledBy || "-")}</div></div>
            </div>
          </div>

          <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
            <thead>
              <tr>
                <th style="border: 1px solid #000; padding: 8px; background: #f1f5f9; text-align: center; width: 5%;">S.No.</th>
                <th style="border: 1px solid #000; padding: 8px; background: #f1f5f9; text-align: left; width: 35%;">Item Description</th>
                <th style="border: 1px solid #000; padding: 8px; background: #f1f5f9; text-align: center; width: 15%;">Qty</th>
                <th style="border: 1px solid #000; padding: 8px; background: #f1f5f9; text-align: right; width: 15%;">Rate (₹)</th>
                <th style="border: 1px solid #000; padding: 8px; background: #f1f5f9; text-align: center; width: 10%;">GST (%)</th>
                <th style="border: 1px solid #000; padding: 8px; background: #f1f5f9; text-align: right; width: 20%;">Total (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="border: 1px solid #000; padding: 8px; text-align: center;">1</td>
                <td style="border: 1px solid #000; padding: 8px;">${escapeHtml(orderData.itemName)}</td>
                <td style="border: 1px solid #000; padding: 8px; text-align: right;">${escapeHtml(orderData.qty)} ${escapeHtml(orderData.qtyUnit)}</td>
                <td style="border: 1px solid #000; padding: 8px; text-align: right;">${Number(orderData.rate).toFixed(2)}</td>
                <td style="border: 1px solid #000; padding: 8px; text-align: center;">${escapeHtml(orderData.gst)}%</td>
                <td style="border: 1px solid #000; padding: 8px; text-align: right;">${baseAmount.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>

          <div style="display: flex; justify-content: flex-end;">
            <table style="width: 50%; border: none;">
              <tr>
                <td style="padding: 5px 8px; font-weight: bold; text-align: right;">Base Amount:</td>
                <td style="padding: 5px 8px; text-align: right;">₹ ${baseAmount.toFixed(2)}</td>
              </tr>
              <tr>
                <td style="padding: 5px 8px; font-weight: bold; text-align: right;">GST (${orderData.gst}%):</td>
                <td style="padding: 5px 8px; text-align: right;">₹ ${gstAmount.toFixed(2)}</td>
              </tr>
              <tr>
                <td style="padding: 5px 8px; font-weight: bold; text-align: right;">Freight:</td>
                <td style="padding: 5px 8px; text-align: right;">₹ ${freightAmount.toFixed(2)}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold; text-align: right; border-top: 2px solid #000; border-bottom: 2px solid #000; font-size: 16px;">Grand Total:</td>
                <td style="padding: 8px; text-align: right; border-top: 2px solid #000; border-bottom: 2px solid #000; font-size: 16px; font-weight: bold;">₹ ${totalAmount.toFixed(2)}</td>
              </tr>
            </table>
          </div>

          <div style="display: flex; justify-content: space-between; margin-top: 60px;">
            <div style="text-align: center; width: 200px; border-top: 1px solid #000; padding-top: 5px; font-weight: bold;">Receiver's Signature</div>
            <div style="text-align: center; width: 200px; border-top: 1px solid #000; padding-top: 5px; font-weight: bold;">Authorized Signatory</div>
          </div>
        </div>
      `;

      const iframe = document.createElement("iframe");

      iframe.style.position = "fixed";
      iframe.style.left = "-9999px";
      iframe.style.top = "0";
      iframe.style.width = "210mm";
      iframe.style.height = "297mm";

      document.body.appendChild(iframe);

      const iframeDoc = iframe.contentWindow.document;

      iframeDoc.open();
      iframeDoc.write(htmlContent);
      iframeDoc.close();

      await new Promise((resolve) => setTimeout(resolve, 300));

      const opt = {
        margin: 0,
        filename: `Dispatch_Order_${orderData.customerName}_${orderData.date}.pdf`,
        image: {
          type: "jpeg",
          quality: 1,
        },
        html2canvas: {
          scale: 2,
          useCORS: true,
          scrollY: 0,
        },
        jsPDF: {
          unit: "mm",
          format: "a4",
          orientation: "portrait",
        },
      };

      await html2pdf().set(opt).from(iframeDoc.body).save();

      document.body.removeChild(iframe);

      return true;
    } catch (err) {
      console.error("PDF error:", err);
      alert("Error generating PDF. Please try again.");
      return false;
    } finally {
      setIsDownloading(false);
    }
  }

  async function handleSave(e) {
    e.preventDefault();

    const next = validate();
    setErrors(next);

    if (Object.keys(next).length > 0) {
      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
      return;
    }

    await saveOrder();
  }

  async function handleDownloadClick() {
    const next = validate();
    setErrors(next);

    if (Object.keys(next).length > 0) {
      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
      return;
    }

    await generatePDF({
      ...form,
      formFilledBy: editingId ? form.formFilledBy : currentUserName,
    });
  }

  async function handleEdit(order) {
    if (order.salesOrderId) {
      await loadLinkedSale(order.salesOrderId, false);
    } else {
      setLinkedSale(null);
    }

    setForm({
      companyCode: order.companyCode || "",
      salesOrderId: order.salesOrderId || "",
      date: order.date || new Date().toISOString().slice(0, 10),
      godownLocation: order.godownLocation || "",
      customerName: order.customerName || "",
      place: order.place || "",
      itemName: order.itemName || "",
      productId: order.productId || "",
      rate: order.rate ?? "",
      gst: String(order.gst ?? "18"),
      qty: order.qty ?? "",
      qtyUnit: order.qtyUnit || "KG",
      transportName: order.transportName || "",
      freight: order.freight ?? "",
      paymentTerms: order.paymentTerms || "",
      invoiceNumber: order.invoiceNumber || "",
      formFilledBy: order.formFilledBy || "",
    });

    setEditingId(order.id);
    setErrors({});

    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(initialForm);
    setLinkedSale(null);
    setErrors({});
  }

  async function handleDelete(id) {
    if (
      !window.confirm(
        "Are you sure you want to delete this dispatch record?"
      )
    ) {
      return;
    }

    try {
      const res = await fetch(
        `/api/dispatch-order?id=${id}`,
        {
          method: "DELETE",
        }
      );

      const data = await res.json();

      if (data.success) {
        await fetchOrders();

        if (String(editingId) === String(id)) {
          cancelEdit();
        }
      } else {
        alert("Failed to delete: " + (data.message || "Unknown error"));
      }
    } catch (err) {
      console.error(err);
      alert("Network error while deleting.");
    }
  }

  function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c]
    );
  }

  const selectedCompany = COMPANIES.find(
    (company) => company.code === form.companyCode
  );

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
              <p className="text-xs text-slate-400">
                Dispatch Management
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <Link
              href="/inventory"
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold hover:bg-slate-900"
            >
              Inventory
            </Link>

            <Link
              href="/sales-orders"
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold hover:bg-slate-900"
            >
              Sales Orders
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6">
          <h1 className="text-3xl font-black tracking-tight">
            {editingId ? "Edit Dispatch Order" : "Create Dispatch Order"}
          </h1>

          <p className="mt-2 text-sm text-slate-500">
            {editingId
              ? "Update the details below and save."
              : "Fill the details below. Aap Save kar sakte hain ya direct Download PDF kar sakte hain."}
          </p>
        </div>

        <section className="mb-10 rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
          <form className="space-y-6" onSubmit={handleSave}>
            {!linkedSale && salesOrders.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <label className={labelClass}>
                  Link Sales Order (optional)
                </label>

                <select
                  value={form.salesOrderId}
                  onChange={(event) =>
                    handleSalesOrderChange(event.target.value)
                  }
                  className={inputClass}
                >
                  <option value="">Standalone dispatch</option>

                  {salesOrders
                    .filter(
                      (sale) =>
                        Number(sale.remainingQty) > 0 ||
                        String(sale.id) === String(form.salesOrderId)
                    )
                    .map((sale) => (
                      <option key={sale.id} value={sale.id}>
                        {sale.orderNumber} · {sale.customerName} · Remaining{" "}
                        {sale.remainingQty} {sale.qtyUnit}
                      </option>
                    ))}
                </select>

                <p className="mt-2 text-xs text-slate-500">
                  Sales Order link karne par Company aur product details
                  automatically fill hongi.
                </p>
              </div>
            )}

            {linkedSale && (
              <div className="rounded-2xl border border-blue-200 bg-blue-50 p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                      Linked Sales Order
                    </p>

                    <p className="mt-1 text-lg font-black text-blue-950">
                      {linkedSale.orderNumber}
                    </p>

                    <p className="mt-1 text-sm text-blue-700">
                      {linkedSale.customerName} · {linkedSale.itemName}
                    </p>

                    <p className="mt-1 text-xs font-bold text-blue-800">
                      Company:{" "}
                      {COMPANIES.find(
                        (company) =>
                          company.code === linkedSale.companyCode
                      )?.name || linkedSale.companyCode}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="rounded-xl bg-white px-3 py-2">
                      <p className="text-slate-400">Ordered</p>
                      <p className="font-black text-slate-800">
                        {linkedSale.qty} {linkedSale.qtyUnit}
                      </p>
                    </div>

                    <div className="rounded-xl bg-white px-3 py-2">
                      <p className="text-slate-400">Dispatched</p>
                      <p className="font-black text-blue-700">
                        {linkedSale.dispatchedQty} {linkedSale.qtyUnit}
                      </p>
                    </div>

                    <div className="rounded-xl bg-white px-3 py-2">
                      <p className="text-slate-400">Remaining</p>
                      <p className="font-black text-amber-700">
                        {linkedSale.remainingQty} {linkedSale.qtyUnit}
                      </p>
                    </div>
                  </div>
                </div>

                <p className="mt-3 text-xs font-semibold text-blue-700">
                  Customer, item, rate, company aur unit Sales Order se
                  locked hain. Partial dispatch supported hai.
                </p>
              </div>
            )}

            {/* COMPANY */}
            <div>
              <label className={labelClass}>
                Company <span className="text-red-500">*</span>
              </label>

              {linkedSale ? (
                <div className={inputClass + " bg-slate-100 font-semibold"}>
                  {selectedCompany?.name || linkedSale.companyCode}
                </div>
              ) : (
                <select
                  name="companyCode"
                  value={form.companyCode}
                  onChange={updateField}
                  className={inputClass}
                >
                  <option value="">Select Company</option>

                  {COMPANIES.map((company) => (
                    <option key={company.code} value={company.code}>
                      {company.name}
                    </option>
                  ))}
                </select>
              )}

              {errors.companyCode && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.companyCode}
                </p>
              )}

              <p className="mt-1 text-xs text-slate-500">
                Standalone Dispatch ke liye company select karna zaroori hai.
                Location Inventory ko affect nahi karegi.
              </p>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label className={labelClass}>
                  Date <span className="text-red-500">*</span>
                </label>

                <input
                  name="date"
                  type="date"
                  value={form.date}
                  onChange={updateField}
                  className={inputClass}
                />

                {errors.date && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.date}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="dispatch-location" className={labelClass}>
                  Location
                </label>

                <input
                  id="dispatch-location"
                  name="godownLocation"
                  list="location-options"
                  value={form.godownLocation}
                  onChange={updateField}
                  className={inputClass}
                  placeholder="Select karein ya type karein"
                  autoComplete="off"
                />

                <datalist id="location-options">
                  {LOCATION_OPTIONS.map((loc) => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label className={labelClass}>
                  Customer Name <span className="text-red-500">*</span>
                </label>

                <input
                  name="customerName"
                  value={form.customerName}
                  onChange={updateField}
                  readOnly={Boolean(linkedSale)}
                  className={
                    inputClass +
                    (linkedSale ? " bg-slate-100" : "")
                  }
                  placeholder="e.g. SHRIRAM ALKALI"
                />

                {errors.customerName && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.customerName}
                  </p>
                )}
              </div>

              <div>
                <label className={labelClass}>
                  Place <span className="text-red-500">*</span>
                </label>

                <input
                  name="place"
                  value={form.place}
                  onChange={updateField}
                  readOnly={Boolean(linkedSale)}
                  className={
                    inputClass +
                    (linkedSale ? " bg-slate-100" : "")
                  }
                  placeholder="e.g. Gwalior"
                />

                {errors.place && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.place}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className={labelClass}>
                Item / Material <span className="text-red-500">*</span>
              </label>

              {linkedSale ? (
                <div className={inputClass + " bg-slate-100 font-semibold"}>
                  {form.itemName}
                </div>
              ) : (
                <SmartProductSelector key={form.itemName} name="itemName" label="" required value={form.itemName}
                  onChange={(itemName, product) => {
                    setForm((previous) => ({ ...previous, itemName, productId: product?.id || "" }));
                    setErrors((previous) => ({ ...previous, itemName: "" }));
                  }} />
              )}

              {errors.itemName && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.itemName}
                </p>
              )}
            </div>

            <div className="grid gap-5 sm:grid-cols-3">
              <div>
                <label className={labelClass}>
                  Rate (₹) <span className="text-red-500">*</span>
                </label>

                <input
                  name="rate"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.rate}
                  onChange={updateField}
                  readOnly={Boolean(linkedSale)}
                  className={
                    inputClass +
                    (linkedSale ? " bg-slate-100" : "")
                  }
                  placeholder="e.g. 1500"
                />

                {errors.rate && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.rate}
                  </p>
                )}
              </div>

              <div>
                <label className={labelClass}>
                  GST (%) <span className="text-red-500">*</span>
                </label>

                <select
                  name="gst"
                  value={form.gst}
                  onChange={updateField}
                  className={inputClass}
                >
                  {GST_OPTIONS.map((g) => (
                    <option key={g} value={g}>
                      {g}%
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelClass}>
                  Qty <span className="text-red-500">*</span>
                </label>

                <div className="flex gap-2">
                  <input
                    name="qty"
                    type="number"
                    min="0.001"
                    max={
                      linkedSale
                        ? Number(linkedSale.remainingQty) +
                          (editingId
                            ? Number(
                                orders.find(
                                  (order) =>
                                    String(order.id) === String(editingId)
                                )?.qty || 0
                              )
                            : 0)
                        : undefined
                    }
                    step="any"
                    value={form.qty}
                    onChange={updateField}
                    className={inputClass}
                    placeholder="e.g. 100"
                  />

                  <select
                    name="qtyUnit"
                    value={form.qtyUnit}
                    onChange={updateField}
                    disabled={Boolean(linkedSale)}
                    className={
                      inputClass +
                      " max-w-[100px] disabled:bg-slate-100"
                    }
                  >
                    <option value="KG">KG</option>
                    <option value="MT">MT</option>
                    <option value="L">L</option>
                    <option value="BAG">BAG</option>
                    <option value="CAN">CAN</option>
                    <option value="CARBO">CARBO</option>
                  </select>
                </div>

                {errors.qty && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.qty}
                  </p>
                )}

                {!INVENTORY_UNITS.includes(form.qtyUnit) && (
                  <p className="mt-1 text-xs text-amber-600">
                    {form.qtyUnit} Inventory stock mein add/subtract nahi hoga.
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className={labelClass}>
                Transport Name <span className="text-red-500">*</span>
              </label>

              <input
                name="transportName"
                value={form.transportName}
                onChange={updateField}
                className={inputClass}
                placeholder="e.g. VRL Logistics"
              />

              {errors.transportName && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.transportName}
                </p>
              )}
            </div>

            <div className="grid gap-5 sm:grid-cols-3">
              <div>
                <label className={labelClass}>Freight (₹)</label>

                <input
                  name="freight"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.freight}
                  onChange={updateField}
                  className={inputClass}
                  placeholder="e.g. 2500"
                />

                {errors.freight && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.freight}
                  </p>
                )}
              </div>

              <div>
                <label className={labelClass}>Payment Terms</label>

                <select
                  name="paymentTerms"
                  value={form.paymentTerms}
                  onChange={updateField}
                  className={inputClass}
                >
                  <option value="">Select payment terms</option>

                  {form.paymentTerms &&
                    !PAYMENT_TERM_OPTIONS.includes(form.paymentTerms) && (
                      <option value={form.paymentTerms}>
                        {form.paymentTerms}
                      </option>
                    )}

                  {PAYMENT_TERM_OPTIONS.map((term) => (
                    <option key={term} value={term}>
                      {term}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelClass}>Invoice Number</label>

                <input
                  name="invoiceNumber"
                  value={form.invoiceNumber}
                  onChange={updateField}
                  className={inputClass}
                  placeholder="e.g. INV-2026-001"
                />
              </div>

              <div>
                <label className={labelClass}>Form Filled By</label>

                <input
                  name="formFilledBy"
                  value={editingId ? form.formFilledBy : currentUserName}
                  readOnly
                  className={`${inputClass} bg-slate-100 text-slate-600`}
                />
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="mb-2 text-sm font-bold text-slate-700">
                Amount Calculation:
              </p>

              <div className="flex justify-between border-b border-slate-200 py-1 text-sm">
                <span className="text-slate-600">Base Amount:</span>
                <span className="font-semibold">
                  ₹{" "}
                  {(
                    (Number(form.qty) || 0) *
                    (Number(form.rate) || 0)
                  ).toFixed(2)}
                </span>
              </div>

              <div className="flex justify-between border-b border-slate-200 py-1 text-sm">
                <span className="text-slate-600">
                  GST ({form.gst}%):
                </span>

                <span className="font-semibold">
                  ₹{" "}
                  {(
                    ((Number(form.qty) || 0) *
                      (Number(form.rate) || 0) *
                      Number(form.gst)) /
                    100
                  ).toFixed(2)}
                </span>
              </div>

              <div className="flex justify-between border-b border-slate-200 py-1 text-sm">
                <span className="text-slate-600">Freight:</span>

                <span className="font-semibold">
                  ₹ {(Number(form.freight) || 0).toFixed(2)}
                </span>
              </div>

              <div className="flex justify-between pt-2 text-base font-bold text-emerald-700">
                <span>Grand Total:</span>

                <span>
                  ₹{" "}
                  {(
                    (Number(form.qty) || 0) *
                      (Number(form.rate) || 0) +
                    ((Number(form.qty) || 0) *
                      (Number(form.rate) || 0) *
                      Number(form.gst)) /
                      100 +
                    (Number(form.freight) || 0)
                  ).toFixed(2)}
                </span>
              </div>
            </div>

            <div className="flex flex-col justify-end gap-3 border-t border-slate-100 pt-4 sm:flex-row">
              <button
                type="button"
                onClick={
                  editingId
                    ? cancelEdit
                    : () => {
                        setForm(initialForm);
                        setLinkedSale(null);
                        setErrors({});
                      }
                }
                className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
              >
                {editingId ? "Cancel Edit" : "Reset Form"}
              </button>

              <button
                type="button"
                onClick={handleDownloadClick}
                disabled={isDownloading || isSaving}
                className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {isDownloading ? "⏳ Generating..." : "📥 Download PDF"}
              </button>

              <button
                type="submit"
                disabled={isSaving || isDownloading}
                className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {isSaving
                  ? "⏳ Saving..."
                  : editingId
                    ? "💾 Update Record"
                    : "💾 Save Record"}
              </button>
            </div>
          </form>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
          <div className="border-b border-slate-100 bg-slate-50 p-5">
            <h2 className="text-xl font-black text-slate-800">
              Dispatch Register
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              History of all dispatched orders.
            </p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                <span><strong>{totalRecords}</strong> matching records</span>
                <label htmlFor="dispatch-page-size" className="font-semibold">Rows per page</label>
                <select
                  id="dispatch-page-size"
                  value={pageSize}
                  disabled={!isReady}
                  onChange={(event) => {
                    setIsReady(false);
                    setPage(1);
                    setPageSize(Number(event.target.value));
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 outline-none focus:border-emerald-500 disabled:opacity-50"
                >
                  {[20, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!isReady || page <= 1}
                  onClick={() => { setIsReady(false); setPage((current) => Math.max(1, current - 1)); }}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Previous
                </button>
                <span className="min-w-24 text-center text-sm font-semibold text-slate-600" aria-live="polite">
                  Page {page} of {Math.max(totalPages, 1)}
                </span>
                <button
                  type="button"
                  disabled={!isReady || totalPages === 0 || page >= totalPages}
                  onClick={() => { setIsReady(false); setPage((current) => current + 1); }}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          </div>

          {!isReady ? (
            <div className="p-12 text-center text-slate-500">
              Loading records...
            </div>
          ) : orders.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-lg font-bold text-slate-800">
                No dispatches yet
              </p>

              <p className="mt-1 text-sm text-slate-500">
                Save a record or generate a PDF to see it here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-4 font-bold">Date</th>
                    <th className="px-5 py-4 font-bold">Company</th>
                    <th className="px-5 py-4 font-bold">Customer / Place</th>
                    <th className="px-5 py-4 font-bold">Item</th>
                    <th className="px-5 py-4 font-bold">Qty</th>
                    <th className="px-5 py-4 font-bold">Invoice / Terms</th>
                    <th className="px-5 py-4 font-bold">Form Filled By</th>
                    <th className="px-5 py-4 font-bold">Total Amount</th>
                    <th className="px-5 py-4 text-center font-bold">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {orders.map((o) => (
                    <tr
                      key={o.id}
                      className="hover:bg-slate-50"
                    >
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">
                        {formatDate(o.date)}
                      </td>

                      <td className="px-5 py-4">
                        <p className="font-bold text-slate-800">
                          {COMPANIES.find(
                            (company) =>
                              company.code === o.companyCode
                          )?.name || o.companyCode || "-"}
                        </p>
                      </td>

                      <td className="px-5 py-4">
                        <p className="font-bold text-slate-800">
                          {o.customerName}
                        </p>

                        <p className="text-xs text-slate-500">
                          {o.place}
                        </p>

                        {o.salesOrderNumber && (
                          <p className="mt-1 inline-block rounded bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-700">
                            Sale: {o.salesOrderNumber}
                          </p>
                        )}
                      </td>

                      <td className="px-5 py-4 font-semibold text-slate-700">
                        {o.itemName}
                      </td>

                      <td className="px-5 py-4 font-bold text-slate-700">
                        {o.qty} {o.qtyUnit}
                      </td>

                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-700">
                          {o.invoiceNumber || "-"}
                        </p>

                        <p className="text-xs text-slate-500">
                          {o.paymentTerms || "-"}
                        </p>
                      </td>

                      <td className="px-5 py-4 font-semibold text-slate-700">
                        {o.formFilledBy || "-"}
                      </td>

                      <td className="px-5 py-4 font-bold text-emerald-700">
                        ₹ {Number(o.totalAmount || 0).toFixed(2)}
                      </td>

                      <td className="px-5 py-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => handleEdit(o)}
                            className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-700 hover:bg-violet-100"
                          >
                            Edit
                          </button>

                          <button
                            onClick={() => generatePDF(o)}
                            disabled={isDownloading}
                            className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                          >
                            PDF
                          </button>

                          <button
                            onClick={() => handleDelete(o.id)}
                            className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function formatDate(iso) {
  if (!iso) return "____/____/________";

  const [y, m, d] = String(iso).slice(0, 10).split("-");

  return `${d}/${m}/${y}`;
}