
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import SmartProductSelector from "@/components/SmartProductSelector";

const units = ["L", "KG", "MT", "BAG"];

const packagingOptions = [
    "50kg can", "30kg can", "Tanker", "210kg drum", "25kg bag", "50kg bag",
];

const COMPANY_DETAILS = {
    SCC: {
        name: "SUDHA CHEMICAL COMPANY",
        address: "Sukh Swaroop Sadan, Danaoli, Lashkar, Gwalior (M.P.) - 474001",
        gstin: "23AEMFS7085R1Z0",
        tan: "BPLS26243A",
        state: "Madhya Pradesh",
        stateCode: "23",
        email: "sales@sudhachemicalcompany.com",
    },
    SCP: {
        name: "SUDHA CORE CHEMICAL PRIVATE LIMITED",
        address: "Sukh Swaroop Sadan, Dana Oli, Laskar, Gwalior - 474001",
        gstin: "23ABPCS5251A1ZK",
        state: "Madhya Pradesh",
        stateCode: "23",
    },
    NAG: {
        name: "M/S NIRMAL AGENCIES (GWALIOR)",
        address: "Sukh Swaroop Sadan, Dana Oli, Lashkar, Gwalior",
        gstin: "23ALNPJ6566G2ZU",
        tan: "BPLM16885B",
        state: "Madhya Pradesh",
        stateCode: "23",
        email: "nirmalagenciesgwl54@gmail.com",
    },
    NAB: {
        name: "NIRMAL AGENCIES (BILASPUR)",
        address: "House No. 10, Sirgitti, Phase 2, Govind Nagar, Bilaspur, Chhattisgarh - 495001",
        gstin: "22ALNPJ6566G1ZX",
        state: "Chhattisgarh",
        stateCode: "22",
    },
};

const inputClass =
    "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-4 focus:ring-violet-500/10";

const labelClass = "mb-1.5 block text-xs font-semibold text-slate-600";

function formatCurrency(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "₹0.00";

    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2,
    }).format(amount);
}

function roundMoney(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getPrintTotals(order, rate) {
    const subtotal = roundMoney(
        Number(order.qty || 0) * Number(order.billingPrice || 0)
    );

    const gst = Number(rate);

    const gstAmount =
        Number.isFinite(gst) && gst >= 0
            ? roundMoney((subtotal * gst) / 100)
            : 0;

    return {
        subtotal,
        gstAmount,
        grandTotal: roundMoney(subtotal + gstAmount),
    };
}

function escapePrintHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    })[char]);
}

function Detail({ label, value }) {
    return (
        <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className="mt-1 break-words text-sm font-semibold text-slate-900">
                {value || "—"}
            </p>
        </div>
    );
}

export default function PurchaseOrdersPage() {
    const [orders, setOrders] = useState([]);
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [totalRecords, setTotalRecords] = useState(0);
    const [totalPages, setTotalPages] = useState(0);
    const [totalOrders, setTotalOrders] = useState(0);
    const [totalBilling, setTotalBilling] = useState(0);
    const [refreshKey, setRefreshKey] = useState(0);
    const [notice, setNotice] = useState("");
    const [noticeType, setNoticeType] = useState("success");
    const [isReady, setIsReady] = useState(false);

    const [viewOrder, setViewOrder] = useState(null);
    const [editingOrder, setEditingOrder] = useState(null);
    const [deleteOrder, setDeleteOrder] = useState(null);

    const [printOrderData, setPrintOrderData] = useState(null);
    const [gstRate, setGstRate] = useState("");
    const [preparedBy, setPreparedBy] = useState("");
    const [paymentTerms, setPaymentTerms] = useState("");
    const [validity, setValidity] = useState("");
    const [isPrinting, setIsPrinting] = useState(false);

    // NEW: HSN loading state
    const [isHsnLoading, setIsHsnLoading] = useState(false);

    function showNotice(message, type = "success") {
        setNotice(message);
        setNoticeType(type);
    }

    useEffect(() => {
        const controller = new AbortController();
        const timer = window.setTimeout(async () => {
            setIsReady(false);
            try {
                const params = new URLSearchParams({
                    page: String(page),
                    pageSize: String(pageSize),
                });
                if (search.trim()) params.set("search", search.trim());

                const res = await fetch(`/api/purchase-orders?${params}`, {
                    cache: "no-store",
                    signal: controller.signal,
                });
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data.error || "Failed to load orders.");
                }

                const nextOrders = data.orders || [];
                const metadata = data.pagination || {};
                setOrders(nextOrders);
                setTotalRecords(Number(metadata.totalRecords) || 0);
                setTotalPages(Number(metadata.totalPages) || 0);
                setTotalOrders(Number(data.totalOrders) || 0);
                setTotalBilling(Number(data.totalBilling) || 0);
                setViewOrder((current) => current
                    ? nextOrders.find((item) => item.id === current.id) || current
                    : null);
                if (metadata.page && metadata.page !== page) setPage(metadata.page);
            } catch (error) {
                if (error.name !== "AbortError") {
                    showNotice(error.message || "Failed to load purchase orders.", "error");
                }
            } finally {
                if (!controller.signal.aborted) setIsReady(true);
            }
        }, 200);

        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [page, pageSize, search, refreshKey]);

    // ==========================================
    // EDIT PURCHASE ORDER
    // ==========================================

    async function saveEdit(event) {
        event.preventDefault();

        if (!editingOrder) return;

        const form = new FormData(event.currentTarget);

        const qty = Number(form.get("qty"));
        const actualPrice = Number(form.get("actualPrice"));
        const discount = Number(form.get("discount"));
        const billingPrice = Number(form.get("billingPrice"));

        if (!Number.isFinite(qty) || qty <= 0) {
            return showNotice(
                "Quantity must be greater than zero.",
                "error"
            );
        }

        if (!Number.isFinite(actualPrice) || actualPrice < 0) {
            return showNotice("Enter a valid actual price.", "error");
        }

        if (
            !Number.isFinite(discount) ||
            discount < 0 ||
            (form.get("discountType") === "percent" && discount > 100)
        ) {
            return showNotice("Enter a valid discount.", "error");
        }

        if (!Number.isFinite(billingPrice) || billingPrice < 0) {
            return showNotice("Enter a valid billing price.", "error");
        }

        const updatedOrder = {
            ...editingOrder,

            manufacturerName: String(
                form.get("manufacturerName") || ""
            ).trim(),

            itemName: String(
                form.get("itemName") || ""
            ).trim(),

            hsnCode: String(
                form.get("hsnCode") || ""
            ).trim(),

            packaging: String(
                form.get("packaging") || ""
            ).trim(),

            qty,
            qtyUnit: String(form.get("qtyUnit") || "KG"),

            actualPrice,
            discount,

            discountType: String(
                form.get("discountType") || "percent"
            ),

            billingPrice,

            place: String(form.get("place") || "").trim(),

            supplierEmail: String(
                form.get("supplierEmail") || ""
            ).trim(),

            exFor: String(form.get("exFor") || ""),

            brokerName: String(
                form.get("brokerName") || ""
            ).trim(),

            brokerContactNumber: String(
                form.get("brokerContactNumber") || ""
            ).trim(),

            brokerEmail: String(
                form.get("brokerEmail") || ""
            ).trim(),
        };

        if (
            !updatedOrder.manufacturerName ||
            !updatedOrder.itemName ||
            !updatedOrder.place
        ) {
            return showNotice(
                "Manufacturer, item and place are required.",
                "error"
            );
        }

        if (
            updatedOrder.brokerContactNumber &&
            !/^[0-9]{10}$/.test(updatedOrder.brokerContactNumber)
        ) {
            return showNotice(
                "Broker contact must be a 10-digit number.",
                "error"
            );
        }

        if (
            updatedOrder.brokerEmail &&
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updatedOrder.brokerEmail)
        ) {
            return showNotice("Enter a valid broker email.", "error");
        }

        try {
            const res = await fetch("/api/purchase-orders", {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(updatedOrder),
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Failed to update order.");
            }

            setEditingOrder(null);

            showNotice(
                `${updatedOrder.purchaseOrderNumber} updated successfully.`
            );

            setIsReady(false);
            setRefreshKey((current) => current + 1);
        } catch (error) {
            showNotice(
                error.message || "Server connection error.",
                "error"
            );
        }
    }

    // ==========================================
    // DELETE PURCHASE ORDER
    // ==========================================

    async function confirmDelete() {
        if (!deleteOrder) return;

        try {
            const res = await fetch(
                `/api/purchase-orders?id=${encodeURIComponent(deleteOrder.id)}`,
                { method: "DELETE" }
            );

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Failed to delete order.");
            }

            showNotice(
                `${deleteOrder.purchaseOrderNumber || "Purchase order"} deleted successfully.`
            );

            setDeleteOrder(null);
            setViewOrder(null);

            setIsReady(false);
            setRefreshKey((current) => current + 1);
        } catch (error) {
            showNotice(
                error.message || "Server connection error.",
                "error"
            );
        }
    }

    // ==========================================
    // OPEN PRINT DETAILS + HSN AUTO FETCH
    // ==========================================

    async function printOrder(order) {
        // Existing saved HSN gets priority.
        setPrintOrderData({
            ...order,
            hsnCode: order.hsnCode || "",
        });

        setGstRate(
            order.gstRate !== null && order.gstRate !== undefined
                ? String(order.gstRate)
                : ""
        );

        setPreparedBy(order.preparedBy || "");
        setPaymentTerms(order.paymentTerms || "");
        setValidity(order.validity || "");

        setNotice("");

        // HSN already exists: no need to fetch.
        if (order.hsnCode || !order.itemName) {
            setIsHsnLoading(false);
            return;
        }

        try {
            setIsHsnLoading(true);

            const res = await fetch(
                `/api/purchase-orders?hsnForItem=${encodeURIComponent(order.itemName)}`
            );

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "HSN fetch failed.");
            }

            // Update only the currently opened Purchase Order.
            setPrintOrderData((current) => {
                if (!current || current.id !== order.id) {
                    return current;
                }

                return {
                    ...current,
                    hsnCode: data.hsnCode || "",
                };
            });

        } catch (error) {
            console.error("HSN Fetch Error:", error);

            showNotice(
                error.message || "Unable to fetch HSN Code.",
                "error"
            );

        } finally {
            setIsHsnLoading(false);
        }
    }

    // ==========================================
    // GENERATE & PRINT
    // ==========================================


    
async function generateAndPrint() {
  if (!printOrderData || isPrinting || isHsnLoading) return;

  const rate = Number(gstRate);

  if (
    gstRate.trim() === "" ||
    !Number.isFinite(rate) ||
    rate < 0 ||
    rate > 100
  ) {
    return showNotice(
      "Please enter a valid GST rate between 0 and 100.",
      "error"
    );
  }

  const printWindow = window.open("", "_blank");

  if (!printWindow) {
    return showNotice(
      "Please allow pop-ups to print the Purchase Order.",
      "error"
    );
  }

  try {
    setIsPrinting(true);

    const response = await fetch("/api/purchase-orders", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: printOrderData.id,
        gstRate: rate,
        preparedBy,
        paymentTerms,
        validity,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Failed to save print details.");
    }

    const savedOrder = data.order;

    const company =
      COMPANY_DETAILS[savedOrder.companyCode] || {
        name: savedOrder.companyName || "PURCHASE ORDER",
        address: "",
        gstin: "",
        tan: "",
        state: "",
        stateCode: "",
        email: "",
      };

    const subtotal = Number(savedOrder.subtotal || 0);
    const gstAmount = Number(savedOrder.gstAmount || 0);
    const grandTotal = Number(savedOrder.grandTotal || 0);

    const quantity = `${savedOrder.qty ?? 0} ${savedOrder.qtyUnit || "KG"}`;
    const priceUnit = savedOrder.qtyUnit || "KG";

    const productRows = [
      ["Item Name", savedOrder.itemName],
      ["HSN Code", savedOrder.hsnCode || "—"],
      ["Packaging", savedOrder.packaging || "—"],
      ["Quantity", quantity],
      ["Place", savedOrder.place || "—"],
      ["Ex / For", savedOrder.exFor || "—"],
    ];

    const productTableRows = productRows
      .map(
        ([label, value]) => `
          <tr>
            <td class="product-label">${escapePrintHtml(label)}</td>
            <td class="product-value">${escapePrintHtml(value)}</td>
          </tr>
        `
      )
      .join("");

    const companyExtra = `
      ${
        company.gstin
          ? `<p>GSTIN: ${escapePrintHtml(company.gstin)}</p>`
          : ""
      }

      ${
        company.tan
          ? `<p>TAN: ${escapePrintHtml(company.tan)} &nbsp; | &nbsp;
             State: ${escapePrintHtml(company.state || "")},
             Code ${escapePrintHtml(company.stateCode || "")}</p>`
          : company.state
            ? `<p>State: ${escapePrintHtml(company.state)},
               Code ${escapePrintHtml(company.stateCode || "")}</p>`
            : ""
      }

      ${
        company.email
          ? `<p>${escapePrintHtml(company.email)}</p>`
          : ""
      }
    `;

    const printHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />

        <title>${escapePrintHtml(savedOrder.purchaseOrderNumber)}</title>

        <style>
          * {
            box-sizing: border-box;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }

          @page {
            size: A4 portrait;
            margin: 5mm;
          }

          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            width: 200mm;
            background: #fff;
            color: #172b32;
            font-family: Arial, Helvetica, sans-serif;
          }

          .print-shell {
            width: 200mm;
            margin: 0;
            padding: 0;
            overflow: visible;
          }

          .page {
            width: 200mm;
            max-width: none;
            margin: 0;
            padding: 0;
            transform-origin: top left;
            break-inside: avoid;
            page-break-inside: avoid;
          }

          /* COMPANY HEADER */

          .company-header {
            text-align: center;
            padding: 10px 12px 8px;
            color: #fff;
            background: #123f43;
            border: 1px solid #000;
          }

          .company-header h1 {
            margin: 0 0 5px;
            color: #fff;
            font-size: 24px;
            font-weight: 800;
            letter-spacing: 0.8px;
          }

          .company-header p {
            margin: 3px 0;
            color: #edf5f3;
            font-size: 11px;
            line-height: 1.3;
          }

          .header-accent {
            height: 4px;
            background: #c6a66b;
          }

          /* DOCUMENT TITLE */

          .document-title {
            margin: 10px 0 9px;
            text-align: center;
            color: #123f43;
            font-size: 23px;
            font-weight: 800;
            letter-spacing: 1.5px;
          }

          .title-line {
            width: 65px;
            height: 3px;
            margin: -5px auto 9px;
            background: #c6a66b;
          }

          /* ORDER META */

          .po-meta {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            padding: 8px 12px;
            margin-bottom: 8px;
            background: #f1f6f5;
            border: 1px solid #000;
          }

          .meta-label {
            display: block;
            margin-bottom: 3px;
            color: #547174;
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.6px;
          }

          .meta-value {
            color: #123f43;
            font-size: 15px;
            font-weight: 800;
          }

          .text-right {
            text-align: right;
          }

          /* SECTION */

          .section {
            margin-top: 8px;
          }

          .section-heading {
            margin: 0 0 5px;
            padding-bottom: 4px;
            color: #123f43;
            border-bottom: 1.5px solid #000;
            font-size: 13px;
            font-weight: 800;
            letter-spacing: 0.6px;
          }

          /* SUPPLIER */

          .supplier-box {
            padding: 6px 10px;
            border: 1px solid #000;
            background: #fff;
          }

          .supplier-name {
            margin: 0 0 4px;
            color: #172b32;
            font-size: 17px;
            font-weight: 800;
          }

          .supplier-email {
            margin: 0;
            color: #26383d;
            font-size: 13px;
            font-weight: 600;
            line-height: 1.3;
            overflow-wrap: anywhere;
          }

          /* PRODUCT DETAILS */

          table {
            width: 100%;
            border-collapse: collapse;
          }

          .product-table {
            border: 1px solid #000;
          }

          .product-table th {
            padding: 6px 10px;
            color: #fff;
            background: #194b4d;
            border: 1px solid #000;
            font-size: 12px;
            text-align: left;
            font-weight: 800;
          }

          .product-table th:last-child,
          .product-table td:last-child {
            text-align: right;
          }

          .product-table td {
            padding: 5px 10px;
            color: #172b32;
            border: 1px solid #000;
            font-size: 13px;
            line-height: 1.2;
            overflow-wrap: anywhere;
          }

          .product-label {
            width: 42%;
            font-weight: 800;
          }

          .product-value {
            font-weight: 600;
          }

          /* PRICE BREAKUP */

          .price-table {
            border: 1px solid #000;
          }

          .price-table td {
            padding: 5px 10px;
            border: 1px solid #000;
            color: #26383d;
            font-size: 13px;
            line-height: 1.2;
          }

          .price-table td:first-child {
            font-weight: 600;
          }

          .price-table td:last-child {
            text-align: right;
            font-weight: 800;
          }

          .price-table .subtotal td {
            color: #123f43;
            background: #edf4f2;
            font-weight: 800;
          }

          /* TERMS */

          .terms-section {
            margin-top: 7px;
            border: 1px solid #000;
          }

          .terms-row {
            display: flex;
            border-bottom: 1px solid #000;
          }

          .terms-row:last-child {
            border-bottom: none;
          }

          .terms-label {
            width: 155px;
            flex-shrink: 0;
            padding: 6px 9px;
            color: #123f43;
            background: #edf4f2;
            border-right: 1px solid #000;
            font-size: 13px;
            font-weight: 800;
          }

          .terms-value {
            flex: 1;
            padding: 6px 9px;
            color: #26383d;
            font-size: 13px;
            font-weight: 600;
            white-space: pre-wrap;
            overflow-wrap: anywhere;
          }

          /* GRAND TOTAL */

          .grand-total {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            margin-top: 8px;
            padding: 10px 14px;
            color: #fff;
            background: #123f43;
            border: 1.5px solid #000;
          }

          .grand-label {
            color: #fff;
            font-size: 16px;
            font-weight: 800;
            letter-spacing: 0.7px;
          }

          .grand-note {
            margin-top: 3px;
            color: #e1ece9;
            font-size: 10px;
          }

          .grand-amount {
            color: #fff;
            text-align: right;
            font-size: 24px;
            font-weight: 800;
            white-space: nowrap;
          }

          /* SIGNATURE */

          .signatures {
            display: flex;
            justify-content: space-between;
            align-items: flex-end;
            margin-top: 18px;
            padding-top: 8px;
            border-top: 1px solid #000;
            color: #172b32;
            font-size: 12px;
            font-weight: 800;
          }

          .prepared-name {
            display: inline-block;
            margin-top: 4px;
            font-size: 11px;
            font-weight: 500;
          }

          .signature-right {
            text-align: right;
          }

          /* PRINT PAGE CONTROL */

          @media print {
            html,
            body {
              width: 200mm !important;
              margin: 0 !important;
              padding: 0 !important;
            }

            .print-shell {
              width: 200mm !important;
              margin: 0 !important;
              padding: 0 !important;
              overflow: visible !important;
            }

            .page {
              width: 200mm !important;
              max-width: none !important;
              margin: 0 !important;
              padding: 0 !important;
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
          }
        </style>
      </head>

      <body>
        <div class="print-shell" id="printShell">
          <main class="page" id="printPage">

            <header>
              <div class="company-header">
                <h1>${escapePrintHtml(company.name)}</h1>
                <p>${escapePrintHtml(company.address || "")}</p>
                ${companyExtra}
              </div>
              <div class="header-accent"></div>
            </header>

            <h2 class="document-title">PURCHASE ORDER</h2>
            <div class="title-line"></div>

            <div class="po-meta">
              <div>
                <span class="meta-label">PURCHASE ORDER NUMBER</span>
                <span class="meta-value">
                  ${escapePrintHtml(savedOrder.purchaseOrderNumber)}
                </span>
              </div>

              <div class="text-right">
                <span class="meta-label">ORDER DATE</span>
                <span class="meta-value">
                  ${escapePrintHtml(savedOrder.orderDate || "—")}
                </span>
              </div>
            </div>

            <section class="section">

              <div class="supplier-box">
                <p class="supplier-name">
                  ${escapePrintHtml(savedOrder.manufacturerName || "—")}
                </p>

                <p class="supplier-email">
                  Supplier Email:
                  ${escapePrintHtml(savedOrder.supplierEmail || "Not provided")}
                </p>
              </div>
            </section>

            <section class="section">
              <h3 class="section-heading">PRODUCT DETAILS</h3>

              <table class="product-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Details</th>
                  </tr>
                </thead>

                <tbody>
                  ${productTableRows}
                </tbody>
              </table>
            </section>

            <section class="section">
              <h3 class="section-heading">PRICE BREAKUP</h3>

              <table class="price-table">
                <tbody>
                  <tr>
                    <td>Actual Price / ${escapePrintHtml(priceUnit)}</td>
                    <td>${formatCurrency(savedOrder.actualPrice)}</td>
                  </tr>

                  <tr>
                    <td>Discount</td>
                    <td>
                      ${escapePrintHtml(savedOrder.discount ?? 0)}
                      ${savedOrder.discountType === "percent" ? "%" : " (Fixed)"}
                    </td>
                  </tr>

                  <tr>
                    <td>Billing Price / ${escapePrintHtml(priceUnit)}</td>
                    <td>${formatCurrency(savedOrder.billingPrice)}</td>
                  </tr>

                  <tr>
                    <td>Quantity</td>
                    <td>${escapePrintHtml(quantity)}</td>
                  </tr>

                  <tr class="subtotal">
                    <td>Subtotal</td>
                    <td>${formatCurrency(subtotal)}</td>
                  </tr>

                  <tr>
                    <td>GST Rate</td>
                    <td>${escapePrintHtml(savedOrder.gstRate)}%</td>
                  </tr>

                  <tr>
                    <td>GST Amount</td>
                    <td>${formatCurrency(gstAmount)}</td>
                  </tr>
                </tbody>
              </table>

              <div class="terms-section">
                <div class="terms-row">
                  <div class="terms-label">VALIDITY</div>
                  <div class="terms-value">
                    ${escapePrintHtml(savedOrder.validity || "N/A")}
                  </div>
                </div>

                <div class="terms-row">
                  <div class="terms-label">PAYMENT TERMS</div>
                  <div class="terms-value">
                    ${escapePrintHtml(savedOrder.paymentTerms || "N/A")}
                  </div>
                </div>
              </div>

              <div class="grand-total">
                <div>
                  <div class="grand-label">GRAND TOTAL</div>
                  <div class="grand-note">
                    Amount inclusive of GST
                  </div>
                </div>

                <div class="grand-amount">
                  ${formatCurrency(grandTotal)}
                </div>
              </div>
            </section>

            <footer class="signatures">
              <div>
                Form Filled By
                <br />
                <span class="prepared-name">
                  ${escapePrintHtml(savedOrder.formFilledBy || savedOrder.preparedBy || "")}
                </span>
              </div>

              <div class="signature-right">
                Authorized Signature
              </div>
            </footer>

          </main>
        </div>

        <script>
          window.onload = async function () {
            const page = document.getElementById("printPage");
            const shell = document.getElementById("printShell");

            try {
              if (document.fonts && document.fonts.ready) {
                await document.fonts.ready;
              }

              // Wait for browser layout
              await new Promise(resolve => setTimeout(resolve, 400));

              if (page && shell) {
                // Reset scaling before measuring
                page.style.transform = "none";
                shell.style.height = "auto";

                // A4: 210mm x 297mm
                // 5mm margins on all sides
                // Use 280mm height for safety against browser rounding
                const availableHeight = (280 * 96) / 25.4;

                // Measure complete content
                const contentHeight = Math.max(
                  page.scrollHeight,
                  page.getBoundingClientRect().height
                );

                if (contentHeight > availableHeight) {
                  const scale = (availableHeight / contentHeight) * 0.995;

                  page.style.transformOrigin = "top left";
                  page.style.transform = "scaleY(" + scale + ")";

                  shell.style.height =
                    (contentHeight * scale + 2) + "px";
                } else {
                  page.style.transform = "none";
                  shell.style.height = contentHeight + "px";
                }
              }

              // Wait for final layout before printing
              await new Promise(resolve => setTimeout(resolve, 300));

              window.focus();
              window.print();

            } catch (error) {
              console.error("Print layout error:", error);
              window.print();
            }
          };
        </script>
      </body>
      </html>
    `;

    printWindow.document.open();
    printWindow.document.write(printHtml);
    printWindow.document.close();

    setOrders((previous) =>
      previous.map((order) =>
        order.id === savedOrder.id ? savedOrder : order
      )
    );

    setViewOrder((current) =>
      current?.id === savedOrder.id ? savedOrder : current
    );

    setPrintOrderData(null);

    showNotice("Purchase Order saved and ready to print.");

  } catch (error) {
    if (printWindow && !printWindow.closed) {
      printWindow.close();
    }

    console.error("Print Error:", error);

    showNotice(
      error.message || "Unable to save or print Purchase Order.",
      "error"
    );
  } finally {
    setIsPrinting(false);
  }
}



    return (
        <main className="min-h-screen bg-slate-100 text-slate-900">

            {/* HEADER */}
            <header className="bg-slate-950 text-white">
                <div className="mx-auto flex max-w-[1600px] flex-col gap-5 px-5 py-6 sm:flex-row sm:items-center sm:justify-between lg:px-8">

                    <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-black shadow-lg">
                            S
                        </div>

                        <div>
                            <p className="text-lg font-bold tracking-wide">
                                SUDHA CHEMICALS
                            </p>

                            <p className="text-xs text-slate-400">
                                Purchase & Supplier Management
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-3">
                        <Link
                            href="/inventory"
                            className="rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold hover:bg-slate-900"
                        >
                            Inventory Dashboard →
                        </Link>

                        <Link
                            href="/purchase-order"
                            className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-bold text-white hover:bg-violet-500"
                        >
                            + New Purchase Order
                        </Link>

                        <Link
                            href="/sales-orders"
                            className="rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold hover:bg-slate-900"
                        >
                            View Sales Orders →
                        </Link>
                    </div>
                </div>
            </header>

            <div className="mx-auto max-w-[1600px] px-4 py-8 sm:px-6 lg:px-8">

                {/* PAGE TITLE */}
                <div className="mb-8">
                    <p className="mb-2 text-sm font-bold uppercase tracking-[0.2em] text-violet-700">
                        Procurement Management
                    </p>

                    <h1 className="text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
                        Purchase Orders
                    </h1>

                    <p className="mt-3 text-sm text-slate-500 sm:text-base">
                        Manage supplier purchases and print purchase order details.
                    </p>
                </div>

                {/* NOTICE */}
                {notice && (
                    <div
                        role="status"
                        className={`mb-6 flex justify-between gap-3 rounded-2xl border bg-white p-4 shadow-sm ${noticeType === "error"
                                ? "border-red-200"
                                : "border-emerald-200"
                            }`}
                    >
                        <p
                            className={`text-sm font-semibold ${noticeType === "error"
                                    ? "text-red-700"
                                    : "text-emerald-700"
                                }`}
                        >
                            {notice}
                        </p>

                        <button
                            type="button"
                            onClick={() => setNotice("")}
                            className="text-lg text-slate-400"
                        >
                            ×
                        </button>
                    </div>
                )}

                {/* SUMMARY CARDS */}
                <div className="mb-7 grid grid-cols-1 gap-4 sm:grid-cols-2">

                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                        <p className="text-sm font-medium text-slate-500">
                            Total Purchase Orders
                        </p>

                        <p className="mt-3 text-3xl font-black text-slate-950">
                            {totalOrders}
                        </p>

                        <p className="mt-2 text-xs text-slate-400">
                            All saved purchase orders
                        </p>
                    </div>

                    <div className="rounded-2xl border border-violet-100 bg-white p-5 shadow-sm">
                        <p className="text-sm font-medium text-slate-500">
                            Total Billing Price
                        </p>

                        <p className="mt-3 break-words text-2xl font-black text-violet-700">
                            {formatCurrency(totalBilling)}
                        </p>

                        <p className="mt-2 text-xs text-slate-400">
                            Sum of saved billing prices
                        </p>
                    </div>

                </div>

                {/* PURCHASE ORDERS TABLE */}
                <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-slate-200/50">

                    <div className="border-b border-slate-100 p-5 sm:p-6">
                        <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">

                            <div>
                                <h2 className="text-lg font-bold text-slate-950">
                                    All Purchase Orders
                                </h2>

                                <p className="mt-1 text-sm text-slate-500">
                                    {totalRecords} matching purchase orders
                                </p>
                            </div>

                            <div className="xl:w-[300px]">
                                <label
                                    className={labelClass}
                                    htmlFor="search-orders"
                                >
                                    Search Orders
                                </label>

                                <input
                                    id="search-orders"
                                    value={search}
                                    onChange={(e) => {
                                        setIsReady(false);
                                        setPage(1);
                                        setSearch(e.target.value);
                                    }}
                                    placeholder="Search PO, supplier, item, HSN..."
                                    className={inputClass}
                                />
                            </div>

                        </div>

                        <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                                <label htmlFor="purchase-order-page-size" className="font-semibold">Rows per page</label>
                                <select
                                    id="purchase-order-page-size"
                                    value={pageSize}
                                    disabled={!isReady}
                                    onChange={(event) => {
                                        setIsReady(false);
                                        setPage(1);
                                        setPageSize(Number(event.target.value));
                                    }}
                                    className={inputClass + " w-auto py-2"}
                                >
                                    {[20, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                                </select>
                                <span>{totalRecords} total records</span>
                            </div>
                            <div className="flex items-center gap-3">
                                <button
                                    type="button"
                                    disabled={!isReady || page <= 1}
                                    onClick={() => { setIsReady(false); setPage((current) => Math.max(1, current - 1)); }}
                                    className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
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
                                    className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    Next
                                </button>
                            </div>
                        </div>
                    </div>

                    {!isReady ? (
                        <div className="p-12 text-center text-sm text-slate-500">
                            Loading purchase orders...
                        </div>
                    ) : orders.length === 0 ? (
                        <div className="px-6 py-16 text-center">

                            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-50 text-3xl">
                                📋
                            </div>

                            <h3 className="mt-5 text-lg font-bold text-slate-900">
                                {totalOrders === 0 && !search.trim()
                                    ? "No purchase orders yet"
                                    : "No matching purchase orders"}
                            </h3>

                            <p className="mt-2 text-sm text-slate-500">
                                {totalOrders === 0 && !search.trim()
                                    ? "Create your first purchase order to see it listed here."
                                    : "Try changing your search text."}
                            </p>

                            {totalOrders === 0 && !search.trim() && (
                                <Link
                                    href="/purchase-order"
                                    className="mt-6 inline-flex rounded-xl bg-violet-700 px-5 py-3 text-sm font-bold text-white"
                                >
                                    Create Purchase Order
                                </Link>
                            )}

                        </div>
                    ) : (
                        <div className="overflow-x-auto">

                            <table className="w-full min-w-[1250px] border-collapse text-left">

                                <thead>
                                    <tr className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                                        {[
                                            "PO Number / Date",
                                            "Company",
                                            "Supplier / Place",
                                            "Item / HSN",
                                            "Quantity",
                                            "Form Filled By",
                                            "Actual Price",
                                            "Discount",
                                            "Billing Price",
                                            "Actions",
                                        ].map((heading) => (
                                            <th
                                                key={heading}
                                                className="px-5 py-4 font-bold"
                                            >
                                                {heading}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>

                                <tbody className="divide-y divide-slate-100">

                                    {orders.map((order) => (
                                        <tr
                                            key={order.id}
                                            className="align-top transition hover:bg-violet-50/30"
                                        >

                                            <td className="px-5 py-5">
                                                <p className="font-bold text-violet-700">
                                                    {order.purchaseOrderNumber || "—"}
                                                </p>

                                                <p className="mt-1 whitespace-nowrap text-xs text-slate-500">
                                                    {order.orderDate || "—"}
                                                </p>
                                            </td>

                                            <td className="px-5 py-5">
                                                <p className="max-w-[200px] break-words text-sm font-semibold">
                                                    {order.companyName || order.companyCode || "Legacy PO"}
                                                </p>
                                            </td>

                                            <td className="px-5 py-5">
                                                <p className="max-w-[190px] break-words font-semibold">
                                                    {order.manufacturerName || "—"}
                                                </p>

                                                <p className="mt-1 text-xs text-slate-500">
                                                    {order.place || "—"}
                                                </p>

                                                <p className="mt-1 break-all text-xs text-slate-400">
                                                    {order.supplierEmail || ""}
                                                </p>
                                            </td>

                                            <td className="px-5 py-5">
                                                <p className="max-w-[180px] break-words font-semibold">
                                                    {order.itemName || "—"}
                                                </p>

                                                <p className="mt-1 text-xs font-semibold text-violet-700">
                                                    HSN: {order.hsnCode || "Not mapped"}
                                                </p>

                                                <p className="mt-1 inline-block rounded bg-violet-50 px-1.5 py-0.5 text-xs font-semibold text-violet-600">
                                                    {order.packaging || "No Packaging"}
                                                </p>
                                            </td>

                                            <td className="px-5 py-5 text-sm font-semibold">
                                                {order.qty ?? "—"} {order.qtyUnit || "KG"}
                                            </td>

                                            <td className="px-5 py-5 text-sm font-semibold text-slate-700">
                                                {order.formFilledBy || order.preparedBy || "—"}
                                            </td>

                                            <td className="whitespace-nowrap px-5 py-5 text-sm">
                                                {formatCurrency(order.actualPrice)}
                                            </td>

                                            <td className="px-5 py-5 text-sm">
                                                {order.discount ?? 0}
                                                {order.discountType === "percent" ? "%" : " (₹)"}
                                            </td>

                                            <td className="whitespace-nowrap px-5 py-5 text-sm font-bold">
                                                {formatCurrency(order.billingPrice)}
                                            </td>

                                            <td className="px-5 py-5">
                                                <div className="flex flex-col items-start gap-2">

                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setEditingOrder({ ...order });
                                                            setNotice("");
                                                        }}
                                                        className="rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-violet-700 hover:bg-violet-50"
                                                    >
                                                        Edit
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() => printOrder(order)}
                                                        className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                                    >
                                                        Print
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setViewOrder(order);
                                                            setNotice("");
                                                        }}
                                                        className="rounded-lg border border-blue-200 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50"
                                                    >
                                                        View
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() => setDeleteOrder(order)}
                                                        className="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50"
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

                <p className="mt-5 text-center text-xs text-slate-400">
                    Sudha Chemicals · Purchase Order Management
                </p>

            </div>

            {/* ==========================================
          PRINT DETAILS MODAL
      ========================================== */}

            {printOrderData && (
                <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-slate-950/70 p-4 backdrop-blur-sm">

                    <section
                        role="dialog"
                        aria-modal="true"
                        className="my-5 w-full max-w-2xl rounded-3xl bg-white shadow-2xl"
                    >

                        <div className="flex items-center justify-between border-b border-slate-100 p-5 sm:p-6">

                            <div>
                                <p className="text-xs font-bold uppercase tracking-widest text-violet-700">
                                    Purchase Order
                                </p>

                                <h2 className="mt-1 text-xl font-black text-slate-950">
                                    Print Details
                                </h2>

                                <p className="mt-1 text-sm text-slate-500">
                                    {printOrderData.purchaseOrderNumber}
                                </p>
                            </div>

                            <button
                                type="button"
                                disabled={isPrinting || isHsnLoading}
                                onClick={() => setPrintOrderData(null)}
                                className="rounded-xl px-3 py-2 text-2xl text-slate-400 hover:bg-slate-100 disabled:opacity-50"
                            >
                                ×
                            </button>

                        </div>

                        <div className="space-y-5 p-5 sm:p-6">

                            {/* COMPANY */}
                            <div className="rounded-2xl bg-violet-50 p-4">
                                <p className="text-xs font-semibold text-violet-700">
                                    COMPANY
                                </p>

                                <p className="mt-1 font-bold text-slate-900">
                                    {COMPANY_DETAILS[printOrderData.companyCode]?.name ||
                                        printOrderData.companyName ||
                                        "Purchase Order"}
                                </p>
                            </div>

                            {/* HSN AUTO FETCH */}
                            <div className="rounded-2xl border border-slate-200 p-4">

                                <div className="flex items-center justify-between gap-3">
                                    <p className="text-xs font-semibold text-slate-500">
                                        PRODUCT HSN CODE
                                    </p>

                                    {isHsnLoading ? (
                                        <span className="text-xs font-semibold text-violet-600">
                                            Fetching...
                                        </span>
                                    ) : printOrderData.hsnCode ? (
                                        <span className="text-xs font-semibold text-emerald-600">
                                            HSN Available
                                        </span>
                                    ) : (
                                        <span className="text-xs font-semibold text-amber-600">
                                            Not Mapped
                                        </span>
                                    )}
                                </div>

                                <p className="mt-1 text-lg font-bold text-violet-700">
                                    {isHsnLoading
                                        ? "Fetching HSN Code..."
                                        : printOrderData.hsnCode || "HSN not mapped"}
                                </p>

                                <p className="mt-1 text-xs text-slate-500">
                                    {printOrderData.itemName}
                                </p>

                            </div>

                            {/* GST AND PREPARED BY */}
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">

                                <div>
                                    <label className={labelClass}>
                                        GST Rate (%) *
                                    </label>

                                    <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.01"
                                        value={gstRate}
                                        onChange={(e) => setGstRate(e.target.value)}
                                        className={inputClass}
                                        placeholder="Enter GST rate"
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Prepared By
                                    </label>

                                    <input
                                        type="text"
                                        value={preparedBy}
                                        onChange={(e) => setPreparedBy(e.target.value)}
                                        className={inputClass}
                                        placeholder="Enter prepared by name"
                                    />
                                </div>

                            </div>

                            {/* PAYMENT TERMS */}
                            <div>
                                <label className={labelClass}>
                                    Payment Terms
                                </label>

                                <textarea
                                    rows={3}
                                    value={paymentTerms}
                                    onChange={(e) => setPaymentTerms(e.target.value)}
                                    className={inputClass}
                                    placeholder="Example: Advance 50%, Balance within 15 Days"
                                />

                                <p className="mt-1 text-xs text-slate-400">
                                    Enter text, numbers, percentage or any payment condition.
                                </p>
                            </div>

                            {/* VALIDITY */}
                            <div>
                                <label className={labelClass}>
                                    Validity
                                </label>

                                <textarea
                                    rows={2}
                                    value={validity}
                                    onChange={(e) => setValidity(e.target.value)}
                                    className={inputClass}
                                    placeholder="Example: Valid for 30 Days from PO Date"
                                />

                                <p className="mt-1 text-xs text-slate-400">
                                    Enter validity manually for this Purchase Order.
                                </p>
                            </div>

                            {/* PRICE CALCULATION */}
                            <div className="rounded-2xl border border-slate-200 p-4">

                                <h3 className="mb-4 font-bold text-slate-900">
                                    Automatic Price Calculation
                                </h3>

                                {(() => {
                                    const totals = getPrintTotals(
                                        printOrderData,
                                        gstRate
                                    );

                                    return (
                                        <div className="space-y-3">

                                            <div className="flex justify-between gap-3 text-sm">
                                                <span className="text-slate-500">
                                                    Quantity
                                                </span>

                                                <strong>
                                                    {printOrderData.qty} {printOrderData.qtyUnit || "KG"}
                                                </strong>
                                            </div>

                                            <div className="flex justify-between gap-3 text-sm">
                                                <span className="text-slate-500">
                                                    Billing Price / Unit
                                                </span>

                                                <strong>
                                                    {formatCurrency(printOrderData.billingPrice)}
                                                </strong>
                                            </div>

                                            <div className="flex justify-between gap-3 border-t border-slate-100 pt-3 text-sm">
                                                <span className="text-slate-600">
                                                    Subtotal
                                                </span>

                                                <strong>
                                                    {formatCurrency(totals.subtotal)}
                                                </strong>
                                            </div>

                                            <div className="flex justify-between gap-3 text-sm">
                                                <span className="text-slate-600">
                                                    GST Amount ({gstRate || 0}%)
                                                </span>

                                                <strong>
                                                    {formatCurrency(totals.gstAmount)}
                                                </strong>
                                            </div>

                                            <div className="flex justify-between gap-3 rounded-xl bg-violet-50 p-4">
                                                <span className="font-bold text-violet-900">
                                                    Grand Total
                                                </span>

                                                <strong className="text-xl text-violet-800">
                                                    {formatCurrency(totals.grandTotal)}
                                                </strong>
                                            </div>

                                        </div>
                                    );
                                })()}

                            </div>

                            {/* ACTION BUTTONS */}
                            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">

                                <button
                                    type="button"
                                    disabled={isPrinting || isHsnLoading}
                                    onClick={() => setPrintOrderData(null)}
                                    className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    Cancel
                                </button>

                                <button
                                    type="button"
                                    disabled={isPrinting || isHsnLoading}
                                    onClick={generateAndPrint}
                                    className="rounded-xl bg-violet-700 px-6 py-3 text-sm font-bold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    {isHsnLoading
                                        ? "Fetching HSN..."
                                        : isPrinting
                                            ? "Saving..."
                                            : "Generate & Print"}
                                </button>

                            </div>

                        </div>
                    </section>
                </div>
            )}

            {/* ==========================================
          EDIT MODAL
      ========================================== */}

            {editingOrder && (
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-sm">

                    <section
                        role="dialog"
                        aria-modal="true"
                        className="my-5 w-full max-w-3xl rounded-3xl bg-white shadow-2xl"
                    >

                        <div className="flex items-center justify-between border-b border-slate-100 p-5 sm:p-6">

                            <div>
                                <h2 className="text-xl font-black text-slate-950">
                                    Edit Purchase Order
                                </h2>

                                <p className="mt-1 text-sm text-slate-500">
                                    {editingOrder.purchaseOrderNumber}
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={() => setEditingOrder(null)}
                                className="rounded-xl px-3 py-2 text-xl text-slate-400 hover:bg-slate-100"
                            >
                                ×
                            </button>

                        </div>

                        <form onSubmit={saveEdit} className="p-5 sm:p-6">

                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">

                                <div>
                                    <label className={labelClass}>
                                        Manufacturer / Trader *
                                    </label>

                                    <input
                                        name="manufacturerName"
                                        required
                                        defaultValue={editingOrder.manufacturerName || ""}
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Item Name *
                                    </label>

                                    <SmartProductSelector key={editingOrder.itemName} name="itemName" label="Item Name" required value={editingOrder.itemName || ""}
                                        onChange={(itemName, product) => setEditingOrder((previous) => ({
                                            ...previous,
                                            itemName,
                                            productId: product?.id || previous.productId || "",
                                        }))} />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        HSN Code
                                    </label>

                                    <input
                                        name="hsnCode"
                                        defaultValue={editingOrder.hsnCode || ""}
                                        className={inputClass}
                                        placeholder="Auto-filled from product HSN master"
                                    />

                                    <p className="mt-1 text-xs text-slate-400">
                                        Entered HSN Code will be used first. If blank, Product HSN Master will be checked.
                                    </p>
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Packaging
                                    </label>

                                    <select
                                        name="packaging"
                                        defaultValue={editingOrder.packaging || ""}
                                        className={inputClass}
                                    >
                                        <option value="">Select packaging type</option>

                                        {packagingOptions.map((pack) => (
                                            <option key={pack} value={pack}>
                                                {pack}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Quantity *
                                    </label>

                                    <div className="flex gap-2">

                                        <input
                                            name="qty"
                                            type="number"
                                            min="0.001"
                                            step="any"
                                            required
                                            defaultValue={editingOrder.qty ?? ""}
                                            className={inputClass}
                                        />

                                        <select
                                            name="qtyUnit"
                                            defaultValue={editingOrder.qtyUnit || "KG"}
                                            className="w-24 rounded-xl border border-slate-200 bg-white px-2 py-2 text-sm"
                                        >
                                            {units.map((unit) => (
                                                <option key={unit} value={unit}>
                                                    {unit}
                                                </option>
                                            ))}
                                        </select>

                                    </div>
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Place *
                                    </label>

                                    <input
                                        name="place"
                                        required
                                        defaultValue={editingOrder.place || ""}
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Supplier Email
                                    </label>

                                    <input
                                        name="supplierEmail"
                                        type="email"
                                        defaultValue={editingOrder.supplierEmail || ""}
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Ex / For *
                                    </label>

                                    <select
                                        name="exFor"
                                        required
                                        defaultValue={editingOrder.exFor || ""}
                                        className={inputClass}
                                    >
                                        <option value="">Select option</option>
                                        <option value="Ex">Ex</option>
                                        <option value="For">For</option>
                                    </select>
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Actual Price (₹) *
                                    </label>

                                    <input
                                        name="actualPrice"
                                        type="number"
                                        min="0"
                                        step="any"
                                        required
                                        defaultValue={editingOrder.actualPrice ?? ""}
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Discount *
                                    </label>

                                    <div className="flex gap-2">

                                        <input
                                            name="discount"
                                            type="number"
                                            min="0"
                                            step="any"
                                            required
                                            defaultValue={editingOrder.discount ?? 0}
                                            className={inputClass}
                                        />

                                        <select
                                            name="discountType"
                                            defaultValue={editingOrder.discountType || "percent"}
                                            className="w-32 rounded-xl border border-slate-200 bg-white px-2 py-2 text-sm"
                                        >
                                            <option value="percent">Percent %</option>
                                            <option value="amount">Fixed ₹</option>
                                        </select>

                                    </div>
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Billing Price (₹) *
                                    </label>

                                    <input
                                        name="billingPrice"
                                        type="number"
                                        min="0"
                                        step="any"
                                        required
                                        defaultValue={editingOrder.billingPrice ?? ""}
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Broker Name
                                    </label>

                                    <input
                                        name="brokerName"
                                        defaultValue={editingOrder.brokerName || ""}
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>
                                        Broker Contact
                                    </label>

                                    <input
                                        name="brokerContactNumber"
                                        type="tel"
                                        maxLength={10}
                                        defaultValue={editingOrder.brokerContactNumber || ""}
                                        className={inputClass}
                                    />
                                </div>

                                <div className="sm:col-span-2">
                                    <label className={labelClass}>
                                        Broker Email
                                    </label>

                                    <input
                                        name="brokerEmail"
                                        type="email"
                                        defaultValue={editingOrder.brokerEmail || ""}
                                        className={inputClass}
                                    />
                                </div>

                            </div>

                            <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">

                                <button
                                    type="button"
                                    onClick={() => setEditingOrder(null)}
                                    className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
                                >
                                    Cancel
                                </button>

                                <button
                                    type="submit"
                                    className="rounded-xl bg-violet-700 px-6 py-3 text-sm font-bold text-white hover:bg-violet-800"
                                >
                                    Save Changes
                                </button>

                            </div>

                        </form>
                    </section>
                </div>
            )}

            {/* ==========================================
          DELETE MODAL
      ========================================== */}

            {deleteOrder && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">

                    <section
                        role="dialog"
                        aria-modal="true"
                        className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
                    >

                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-xl text-red-600">
                            !
                        </div>

                        <h2 className="mt-4 text-xl font-black text-slate-950">
                            Delete Purchase Order?
                        </h2>

                        <p className="mt-2 text-sm leading-6 text-slate-500">
                            Are you sure you want to delete{" "}
                            <strong className="text-slate-800">
                                {deleteOrder.purchaseOrderNumber || "this order"}
                            </strong>
                            ? This action cannot be undone.
                        </p>

                        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">

                            <button
                                type="button"
                                onClick={() => setDeleteOrder(null)}
                                className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
                            >
                                Cancel
                            </button>

                            <button
                                type="button"
                                onClick={confirmDelete}
                                className="rounded-xl bg-red-600 px-5 py-3 text-sm font-bold text-white hover:bg-red-700"
                            >
                                Delete Order
                            </button>

                        </div>

                    </section>
                </div>
            )}

            {/* ==========================================
          VIEW MODAL
      ========================================== */}

            {viewOrder && (
                <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-sm">

                    <section
                        role="dialog"
                        aria-modal="true"
                        className="my-5 max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl bg-white shadow-2xl"
                    >

                        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white p-5 sm:p-6">

                            <div>
                                <p className="text-xs font-bold uppercase tracking-widest text-violet-700">
                                    {viewOrder.companyName || "Sudha Chemicals"}
                                </p>

                                <h2 className="mt-1 text-xl font-black text-slate-950 sm:text-2xl">
                                    Purchase Order Details
                                </h2>

                                <p className="mt-1 text-sm text-slate-500">
                                    {viewOrder.purchaseOrderNumber || "Purchase Order"}
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={() => setViewOrder(null)}
                                className="rounded-xl px-3 py-2 text-2xl text-slate-400 hover:bg-slate-100"
                            >
                                ×
                            </button>

                        </div>

                        <div className="space-y-7 p-5 sm:p-7">

                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 p-4">

                                <div>
                                    <p className="text-xs font-semibold text-slate-500">
                                        Purchase Order Number
                                    </p>

                                    <p className="mt-1 font-bold text-violet-700">
                                        {viewOrder.purchaseOrderNumber || "—"}
                                    </p>
                                </div>

                                <div>
                                    <p className="text-xs font-semibold text-slate-500">
                                        Company
                                    </p>

                                    <p className="mt-1 text-sm font-bold text-slate-900">
                                        {viewOrder.companyCode || "Legacy"}
                                    </p>
                                </div>

                            </div>

                            {/* SUPPLIER & ITEM DETAILS */}
                            <section>

                                <h3 className="mb-4 border-b border-slate-100 pb-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                    Supplier & Item Details
                                </h3>

                                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">

                                    <Detail label="Order Date" value={viewOrder.orderDate} />

                                    <Detail
                                        label="Manufacturer / Trader"
                                        value={viewOrder.manufacturerName}
                                    />

                                    <Detail
                                        label="Item Name"
                                        value={viewOrder.itemName}
                                    />

                                    <Detail
                                        label="HSN Code"
                                        value={viewOrder.hsnCode}
                                    />

                                    <Detail
                                        label="Packaging"
                                        value={viewOrder.packaging}
                                    />

                                    <Detail
                                        label="Quantity"
                                        value={`${viewOrder.qty ?? "—"} ${viewOrder.qtyUnit || "KG"}`}
                                    />

                                    <Detail label="Place" value={viewOrder.place} />

                                    <Detail
                                        label="Supplier Email"
                                        value={viewOrder.supplierEmail}
                                    />

                                    <Detail
                                        label="Ex / For"
                                        value={viewOrder.exFor}
                                    />

                                </div>
                            </section>

                            {/* PRICING */}
                            <section>

                                <h3 className="mb-4 border-b border-slate-100 pb-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                    Pricing
                                </h3>

                                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">

                                    <Detail
                                        label="Actual Price"
                                        value={formatCurrency(viewOrder.actualPrice)}
                                    />

                                    <Detail
                                        label="Discount"
                                        value={`${viewOrder.discount ?? 0}${viewOrder.discountType === "percent" ? "%" : " (Fixed ₹)"}`}
                                    />

                                    <Detail
                                        label="Billing Price"
                                        value={formatCurrency(viewOrder.billingPrice)}
                                    />

                                </div>
                            </section>

                            {/* BROKER DETAILS */}
                            <section>

                                <h3 className="mb-4 border-b border-slate-100 pb-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                    Broker Details
                                </h3>

                                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">

                                    <Detail
                                        label="Broker Name"
                                        value={viewOrder.brokerName}
                                    />

                                    <Detail
                                        label="Broker Contact Number"
                                        value={viewOrder.brokerContactNumber}
                                    />

                                    <Detail
                                        label="Broker Email"
                                        value={viewOrder.brokerEmail}
                                    />

                                </div>
                            </section>

                            {/* SAVED PRINT DETAILS */}
                            <section>

                                <h3 className="mb-4 border-b border-slate-100 pb-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                    Saved Print Details
                                </h3>

                                {viewOrder.subtotal !== null &&
                                    viewOrder.subtotal !== undefined ? (

                                    <div className="rounded-2xl border border-violet-100 bg-violet-50/50 p-4">

                                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">

                                            <Detail
                                                label="Subtotal"
                                                value={formatCurrency(viewOrder.subtotal)}
                                            />

                                            <Detail
                                                label="GST Rate"
                                                value={`${viewOrder.gstRate}%`}
                                            />

                                            <Detail
                                                label="GST Amount"
                                                value={formatCurrency(viewOrder.gstAmount)}
                                            />

                                            <Detail
                                                label="Grand Total"
                                                value={formatCurrency(viewOrder.grandTotal)}
                                            />

                                        </div>

                                        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-violet-100 pt-3 sm:grid-cols-2">

                                            <Detail
                                                label="Prepared By"
                                                value={viewOrder.preparedBy}
                                            />

                                            <Detail
                                                label="Form Filled By"
                                                value={viewOrder.formFilledBy || viewOrder.preparedBy}
                                            />

                                            <Detail
                                                label="Payment Terms"
                                                value={viewOrder.paymentTerms}
                                            />

                                            <Detail
                                                label="Validity"
                                                value={viewOrder.validity}
                                            />

                                        </div>

                                    </div>

                                ) : (

                                    <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
                                        Print details have not been generated for this Purchase Order yet.
                                    </p>

                                )}

                            </section>

                            {/* VIEW ACTIONS */}
                            <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:justify-end">

                                <button
                                    type="button"
                                    onClick={() => printOrder(viewOrder)}
                                    className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                                >
                                    {viewOrder.subtotal !== null &&
                                        viewOrder.subtotal !== undefined
                                        ? "Reprint Purchase Order"
                                        : "Generate Print"}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setEditingOrder({ ...viewOrder });
                                        setViewOrder(null);
                                    }}
                                    className="rounded-xl bg-violet-700 px-5 py-3 text-sm font-bold text-white hover:bg-violet-800"
                                >
                                    Edit Purchase Order
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setViewOrder(null)}
                                    className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
                                >
                                    Close
                                </button>

                            </div>

                        </div>
                    </section>
                </div>
            )}

        </main>
    );
}
