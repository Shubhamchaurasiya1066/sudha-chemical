"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const companies = [
    "Sudha Chemical Company",
    "Sudha Core Chemical Pvt. Ltd.",
    "Nirmal Agencies Gwalior",
    "Nirmal Agencies Bilaspur",
];

const initialForm = {
    companyName: "", manufacturerName: "", place: "",
    orderDate: new Date().toISOString().slice(0, 10),
    qty: "", qtyUnit: "KG", filledBy: "", ipAddress: "",
    customerName: "", customerAddress: "", customerNumber: "", emailId: "",
    purchaseNumber: "", shippingAddress: "",
    rate: "", freight: "", exFor: "", paymentTerms: "", itemName: "",
    brokerName: "", brokerContactNumber: "", brokerEmailId: "",
    otherPersonName: "", gstExtra: false,
};

const fields = [
    { name: "customerName", label: "Customer Name", placeholder: "Enter customer name", required: true },
    { name: "customerAddress", label: "Customer Address", placeholder: "Enter complete address", required: true, textarea: true },
    { name: "customerNumber", label: "Customer Number", placeholder: "10-digit mobile number", type: "tel", required: true },
    { name: "emailId", label: "Customer Email ID", placeholder: "customer@example.com", type: "email", required: true },
    { name: "rate", label: "Rate (₹)", placeholder: "Enter rate", type: "number", required: true },
    { name: "freight", label: "Freight (₹)", placeholder: "Enter freight amount", type: "number", required: false },
    { name: "brokerName", label: "Broker Name", placeholder: "Enter broker name" },
    { name: "brokerContactNumber", label: "Broker Contact Number", placeholder: "10-digit mobile number", type: "tel" },
    { name: "brokerEmailId", label: "Broker Email ID", placeholder: "broker@example.com", type: "email" },
];

function Field({ field, value, onChange, error }) {
    const common = {
        id: field.name, name: field.name, value, onChange, placeholder: field.placeholder,
        required: field.required,
        className: `w-full rounded-xl border bg-white px-4 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${error ? "border-red-400" : "border-slate-200"}`,
    };

    return (
        <div className={field.name === "customerAddress" ? "md:col-span-2" : ""}>
            <label htmlFor={field.name} className="mb-2 block text-sm font-semibold text-slate-700">
                {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            {field.textarea ? <textarea {...common} rows={3} /> : <input {...common} type={field.type || "text"} />}
            {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
        </div>
    );
}

export default function SalesOrderPage() {
    const [form, setForm] = useState(initialForm);
    const [errors, setErrors] = useState({});
    const [success, setSuccess] = useState("");
    
    // Stock States
    const [stockData, setStockData] = useState([]);
    const [loadingStock, setLoadingStock] = useState(true);
    const [savedOrders, setSavedOrders] = useState([]);
    const [customManufacturer, setCustomManufacturer] = useState(false);
    const [customPlace, setCustomPlace] = useState(false);

    useEffect(() => {
        if (!success) return;
        const timeoutId = window.setTimeout(() => setSuccess(""), 4500);
        return () => window.clearTimeout(timeoutId);
    }, [success]);

    // Fetch stock data
    useEffect(() => {
        async function fetchStock() {
            try {
                const res = await fetch('/api/available-stock');
                const data = await res.json();
                if (data.success) setStockData(data.stock);
            } catch (err) {
                console.error("Stock fetch error", err);
            } finally {
                setLoadingStock(false);
            }
        }
        fetchStock();
    }, []);

    useEffect(() => {
        fetch('/api/sales-orders').then((res) => res.json()).then((data) => {
            if (data.orders) setSavedOrders(data.orders);
        }).catch(() => {});
    }, []);

    // Derived dropdown options from stock
    const uniqueManufacturers = Array.from(new Set([
        ...stockData.map(s => s.manufacturer),
        ...savedOrders.map((order) => order.manufacturerName),
    ])).filter(Boolean);
    
    const manufacturerStock = form.manufacturerName
        ? stockData.filter((stock) => stock.manufacturer === form.manufacturerName)
        : [];

    const availablePlaces = Array.from(new Set([
        ...manufacturerStock.map((stock) => stock.place),
        ...savedOrders.filter((order) => order.manufacturerName === form.manufacturerName).map((order) => order.place),
    ])).filter(Boolean);

    // Manufacturer select hote hi products dikhao. Place select hone ke baad
    // list ko us place ke stock tak narrow karo.
    const matchingStock = form.place
        ? manufacturerStock.filter((stock) => stock.place === form.place)
        : manufacturerStock;
    const availableItems = Array.from(
        new Map(
            matchingStock.map((stock) => [
                `${stock.itemName}::${stock.unit}`,
                stock,
            ])
        ).values()
    );

    // Selected item stock check
    const selectedStock = availableItems.find(i => i.itemName === form.itemName && i.unit === form.qtyUnit);
    const currentAvailableQty = selectedStock ? selectedStock.availableQty : 0;
    const willBeNegative = form.qty && (currentAvailableQty - Number(form.qty) < 0);

    const showDestinationField = true;

    function updateField(event) {
        const { name, value } = event.target;
        setForm((previous) => {
            const next = { ...previous, [name]: value };

            if (name === "manufacturerName") {
                next.place = "";
                next.itemName = "";
                setCustomPlace(false);
            }
            if (name === "place") {
                next.itemName = "";
            }
            if (name === "itemName") {
                const item = availableItems.find(i => i.itemName === value);
                if (item) {
                    next.qtyUnit = item.unit;

                    // Agar selected product sirf ek place par hai to place bhi
                    // automatically select kar do.
                    if (!next.place) {
                        const itemPlaces = Array.from(
                            new Set(
                                manufacturerStock
                                    .filter((stock) => stock.itemName === value && stock.place)
                                    .map((stock) => stock.place)
                            )
                        );
                        if (itemPlaces.length === 1) next.place = itemPlaces[0];
                    }
                }
            }
            if (name === "exFor" && value === "For") {
                next.freight = "";
            }

            return next;
        });

        setErrors((previous) => ({
            ...previous,
            [name]: "",
            ...(name === "manufacturerName" ? { place: "", itemName: "" } : {}),
            ...(name === "place" ? { itemName: "" } : {}),
        }));
        setSuccess("");
    }

    function validate() {
        const nextErrors = {};

        if (!form.companyName) nextErrors.companyName = "Please select a company.";
        if (!form.manufacturerName) nextErrors.manufacturerName = "Please select a manufacturer/trader.";

        if (!form.place.trim()) {
            nextErrors.place = "Please select a destination / place.";
        }

        if (
            !form.qty ||
            !Number.isFinite(Number(form.qty)) ||
            Number(form.qty) <= 0
        ) {
            nextErrors.qty = "Quantity must be greater than zero.";
        } 

        if (!form.customerName.trim()) {
            nextErrors.customerName = "Customer name is required.";
        }
        if (!form.customerAddress.trim()) {
            nextErrors.customerAddress = "Customer address is required.";
        }

        if (!/^[0-9]{10}$/.test(form.customerNumber.trim())) {
            nextErrors.customerNumber = "Enter a valid 10-digit mobile number.";
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.emailId.trim())) {
            nextErrors.emailId = "Enter a valid email address.";
        }

        if (form.rate === "" || Number(form.rate) < 0) {
            nextErrors.rate = "Enter a valid rate.";
        }

        if (
            form.freight !== "" &&
            (!Number.isFinite(Number(form.freight)) || Number(form.freight) < 0)
        ) {
            nextErrors.freight = "Enter a valid freight amount.";
        }

        if (!form.exFor) nextErrors.exFor = "Please select Ex/For.";
        if (!form.paymentTerms.trim()) {
            nextErrors.paymentTerms = "Payment terms are required.";
        }
        if (!form.itemName.trim()) {
            nextErrors.itemName = "Item name is required.";
        }

        if (
            form.brokerContactNumber &&
            !/^[0-9]{10}$/.test(form.brokerContactNumber.trim())
        ) {
            nextErrors.brokerContactNumber = "Enter a valid 10-digit mobile number.";
        }

        if (
            form.brokerEmailId &&
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.brokerEmailId.trim())
        ) {
            nextErrors.brokerEmailId = "Enter a valid broker email address.";
        }

        if (!form.filledBy.trim()) {
            nextErrors.filledBy = "Please enter the name of the person filling the form.";
        }

        return nextErrors;
    }

    async function handleSubmit(event) {
        event.preventDefault();

        const nextErrors = validate();
        setErrors(nextErrors);
        setSuccess("");

        if (Object.keys(nextErrors).length > 0) {
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }

        try {
            let capturedIpAddress = "Unavailable";

            try {
                const response = await fetch("/api/client-info", {
                    cache: "no-store",
                });

                if (response.ok) {
                    const clientInfo = await response.json();
                    capturedIpAddress = clientInfo.ipAddress || "Unavailable";
                }
            } catch {
                // Order will still be saved if IP lookup fails.
            }

            const now = new Date();
            const nextSerial = Math.floor(Math.random() * 10000) + 1; 
            const orderNumber = `SC-${now.getFullYear()}-${String(nextSerial).padStart(4, "0")}`;

            const newOrder = {
                ...form,
                place: showDestinationField ? form.place : "",
                freight: form.exFor === "For" ? 0 : Number(form.freight) || 0,
                ipAddress: capturedIpAddress,
                orderNumber,
                orderDate: form.orderDate,
                id: `${now.getTime()}-${nextSerial}`,
            };

            const res = await fetch('/api/sales-orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(newOrder),
            });

            const data = await res.json();

            if (res.ok) {
                setForm(initialForm);
                setCustomManufacturer(false);
                setCustomPlace(false);
                setErrors({});
                setSuccess(`Sales Order ${orderNumber} submitted successfully!`);
                window.scrollTo({ top: 0, behavior: "smooth" });
                
                // Refresh stock
                fetch('/api/available-stock').then(r => r.json()).then(d => {
                    if(d.success) setStockData(d.stock);
                });
            } else {
                setErrors({ form: "Database Error: " + data.error });
            }

        } catch (error) {
            setErrors({
                form: "Unable to save this order. Please check your server connection.",
            });
        }
    }

    return (
        <main className="min-h-screen w-full max-w-full overflow-x-clip bg-slate-100 text-slate-900">
            <header className="bg-slate-950 text-white">
                <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-6 sm:flex-row sm:items-center sm:justify-between lg:px-8">
                    <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500 text-xl font-black shadow-lg shadow-blue-500/20">
                            S
                        </div>
                        <div>
                            <p className="text-lg font-bold tracking-wide">
                                SUDHA CHEMICALS
                            </p>
                            <p className="text-xs text-slate-400">
                                Sales & Order Management
                            </p>
                        </div>
                    </div>

                    <Link
                        href="/sales-orders"
                        className="inline-flex items-center justify-center rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold transition hover:border-blue-400 hover:bg-slate-900"
                    >
                        View Sales Orders <span className="ml-2">→</span>
                    </Link>
                </div>
            </header>

            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
                <div className="mb-8">
                    <p className="mb-2 text-sm font-bold uppercase tracking-[0.2em] text-blue-700">
                        Order Management
                    </p>
                    <h1 className="text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
                        Sales Order
                    </h1>
                    <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-500 sm:text-base">
                        Create and record customer orders with accurate product, pricing,
                        delivery and payment details.
                    </p>
                </div>

                {success && (
                    <div
                        role="status"
                        aria-live="polite"
                        className="fixed right-4 top-4 z-[100] flex w-[calc(100%-2rem)] max-w-md items-start gap-3 rounded-2xl border border-emerald-200 bg-white p-4 text-sm text-slate-800 shadow-2xl shadow-emerald-900/10 sm:right-6 sm:top-6"
                    >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-lg font-black text-emerald-700">
                            ✓
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="font-bold text-emerald-800">Sales Order Saved!</p>
                            <p className="mt-1 break-words text-slate-600">{success}</p>
                            <Link href="/sales-orders" className="mt-2 inline-block font-semibold text-blue-700 underline underline-offset-2">
                                View orders
                            </Link>
                        </div>
                        <button
                            type="button"
                            onClick={() => setSuccess("")}
                            aria-label="Dismiss notification"
                            className="rounded-lg px-2 py-1 text-lg leading-none text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        >
                            ×
                        </button>
                    </div>
                )}

                {errors.form && (
                    <div
                        role="alert"
                        className="mb-6 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700"
                    >
                        {errors.form}
                    </div>
                )}
                <form
                    onSubmit={handleSubmit}
                    noValidate
                    className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-slate-200/60"
                >
                    <div className="border-b border-slate-100 bg-gradient-to-r from-blue-50 to-white px-6 py-6 sm:px-8">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                                <h2 className="text-lg font-bold text-slate-900">
                                    Order Information
                                </h2>
                                <p className="mt-1 text-sm text-slate-500">
                                    Fields marked with * are required.
                                </p>
                            </div>
                            <span className="w-fit rounded-full bg-blue-100 px-3 py-1.5 text-xs font-bold text-blue-800">
                                NEW SALES ORDER
                            </span>
                        </div>
                    </div>

                    <div className="min-w-0 space-y-8 p-4 sm:p-6 lg:p-8">
                        {/* SECTION 01: COMPANY & ORDER DETAILS */}
                        <section>
                            <h3 className="mb-5 flex items-center gap-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
                                    01
                                </span>
                                Company & Order Details
                            </h3>

                            <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2">
                                <div className="md:col-span-2">
                                    <label
                                        htmlFor="companyName"
                                        className="mb-2 block text-sm font-semibold text-slate-700"
                                    >
                                        Company Name <span className="text-red-500">*</span>
                                    </label>

                                    <select
                                        id="companyName"
                                        name="companyName"
                                        value={form.companyName}
                                        onChange={updateField}
                                        className={`w-full rounded-xl border bg-white px-4 py-4 text-base font-semibold outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${errors.companyName
                                            ? "border-red-400"
                                            : "border-slate-200"
                                            }`}
                                    >
                                        <option value="">Select company</option>
                                        {companies.map((company) => (
                                            <option key={company} value={company}>
                                                {company}
                                            </option>
                                        ))}
                                    </select>

                                    {errors.companyName && (
                                        <p className="mt-1 text-xs text-red-600">
                                            {errors.companyName}
                                        </p>
                                    )}
                                </div>

                                <div className="md:col-span-2">
                                    <label
                                        htmlFor="manufacturerName"
                                        className="mb-2 block text-sm font-semibold text-slate-700"
                                    >
                                        Manufacturer / Trader Name <span className="text-red-500">*</span>
                                    </label>

                                    <select
                                        id="manufacturerName"
                                        value={customManufacturer ? "__other__" : form.manufacturerName}
                                        onChange={(event) => {
                                            const value = event.target.value;
                                            setCustomManufacturer(value === "__other__");
                                            setCustomPlace(false);
                                            updateField({ target: { name: "manufacturerName", value: value === "__other__" ? "" : value } });
                                        }}
                                        className={`w-full rounded-xl border bg-white px-4 py-4 text-base font-semibold outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${errors.manufacturerName
                                            ? "border-red-400"
                                            : "border-slate-200"
                                            }`}
                                    >
                                        <option value="">Select manufacturer / trader</option>
                                        {loadingStock ? <option disabled>Loading...</option> : uniqueManufacturers.map((manufacturer) => (
                                            <option key={manufacturer} value={manufacturer}>
                                                {manufacturer}
                                            </option>
                                        ))}
                                        <option value="__other__">+ Add another manufacturer / trader</option>
                                    </select>
                                    {customManufacturer && <input value={form.manufacturerName} onChange={updateField} name="manufacturerName" placeholder="Enter manufacturer / trader name" className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" />}

                                    {errors.manufacturerName && (
                                        <p className="mt-1 text-xs text-red-600">
                                            {errors.manufacturerName}
                                        </p>
                                    )}
                                </div>

                                {showDestinationField && (
                                    <div className="md:col-span-2">
                                        <label
                                            htmlFor="place"
                                            className="mb-2 block text-sm font-semibold text-slate-700"
                                        >
                                            Destination / Place <span className="text-red-500">*</span>
                                        </label>

                                        <select
                                            id="place"
                                            value={customPlace ? "__other__" : form.place}
                                            onChange={(event) => {
                                                const value = event.target.value;
                                                setCustomPlace(value === "__other__");
                                                updateField({ target: { name: "place", value: value === "__other__" ? "" : value } });
                                            }}
                                            className={`w-full rounded-xl border bg-white px-4 py-4 text-base font-semibold outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 ${errors.place
                                                ? "border-red-400"
                                                : "border-emerald-200"
                                                }`}
                                        >
                                            <option value="">Select destination / place</option>
                                            {availablePlaces.map((destination) => (
                                                <option key={destination} value={destination}>
                                                    📍 {destination}
                                                </option>
                                            ))}
                                            <option value="__other__">+ Add another destination</option>
                                        </select>
                                        {customPlace && <input value={form.place} onChange={updateField} name="place" placeholder="Enter destination / place" className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10" />}

                                        {errors.place && (
                                            <p className="mt-1 text-xs text-red-600">
                                                {errors.place}
                                            </p>
                                        )}
                                    </div>
                                )}

                                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 md:col-span-2">
                                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                        Serial Number
                                    </p>
                                    <p className="mt-1 text-sm font-bold text-slate-700">
                                        Auto-generated on submission
                                    </p>
                                </div>

                                <div>
                                    <label htmlFor="orderDate" className="mb-2 block text-sm font-semibold text-slate-700">Order Date <span className="text-red-500">*</span></label>
                                    <input id="orderDate" name="orderDate" type="date" value={form.orderDate} onChange={updateField} className={`w-full rounded-xl border bg-white px-4 py-4 text-base font-semibold outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${errors.orderDate ? "border-red-400" : "border-slate-200"}`} />
                                    {errors.orderDate && <p className="mt-1 text-xs text-red-600">{errors.orderDate}</p>}
                                </div>
                            </div>
                        </section>

                        <div className="border-t border-slate-100" />

                        {/* SECTION 02: CUSTOMER & PRICING DETAILS */}
                        <section>
                            <h3 className="mb-5 flex items-center gap-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                                    02
                                </span>
                                Customer & Pricing Details
                            </h3>

                            <div className="grid gap-5 md:grid-cols-2">
                                {/* Customer fields: Name, Address, Number, Email */}
                                {fields.slice(0, 4).map((field) => (
                                    <Field
                                        key={field.name}
                                        field={field}
                                        value={form[field.name]}
                                        onChange={updateField}
                                        error={errors[field.name]}
                                    />
                                ))}

                                <Field
                                    field={{ name: "purchaseNumber", label: "Purchase Number", placeholder: "Enter purchase number" }}
                                    value={form.purchaseNumber}
                                    onChange={updateField}
                                />
                                <Field
                                    field={{ name: "shippingAddress", label: "Shipping Address", placeholder: "Enter shipping address", textarea: true }}
                                    value={form.shippingAddress}
                                    onChange={updateField}
                                />

                                <div>
                                    <label htmlFor="itemName" className="mb-2 block text-sm font-semibold text-slate-700">
                                        Item / Chemical Name <span className="text-red-500">*</span>
                                    </label>
                                    <select
                                        id="itemName"
                                        name="itemName"
                                        value={form.itemName}
                                        onChange={updateField}
                                        className={`w-full rounded-xl border bg-white px-4 py-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${errors.itemName ? "border-red-400" : "border-slate-200"}`}
                                    >
                                        <option value="">Select chemical / product</option>
                                        {availableItems.map((i) => (
                                            <option key={`${i.itemName}-${i.unit}`} value={i.itemName}>
                                                {i.itemName} ({i.unit})
                                            </option>
                                        ))}
                                    </select>
                                    {errors.itemName && <p className="mt-1 text-xs text-red-600">{errors.itemName}</p>}
                                </div>

                                <div className="w-full min-w-0">
                                    <label htmlFor="qty" className="mb-2 block text-sm font-semibold text-slate-700">
                                        Quantity <span className="text-red-500">*</span>
                                    </label>
                                    <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_100px] gap-2">
                                        <input
                                            id="qty"
                                            name="qty"
                                            type="number"
                                            min="0.001"
                                            step="any"
                                            value={form.qty}
                                            onChange={updateField}
                                            placeholder="e.g. 100"
                                            className="block w-full min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
                                        />
                                        <select
                                            name="qtyUnit"
                                            value={form.qtyUnit}
                                            onChange={updateField}
                                            aria-label="Quantity unit"
                                            className="block w-full min-w-0 rounded-xl border border-slate-200 bg-white px-2 py-3 text-sm font-semibold text-slate-800 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
                                        >
                                            <option value="L">L</option>
                                            <option value="KG">KG</option>
                                            <option value="MT">MT</option>
                                            <option value="BAG">BAG</option>
                                        </select>
                                    </div>
                                    {errors.qty && <p className="mt-1 text-xs text-red-600">{errors.qty}</p>}
                                    
                                    {/* Stock Warning */}
                                    {selectedStock && (
                                        <p className={`text-xs mt-1 font-bold ${willBeNegative ? "text-red-600" : "text-emerald-600"}`}>
                                            Available: {currentAvailableQty} {form.qtyUnit} {willBeNegative && `(Warning: ${currentAvailableQty - Number(form.qty)} will remain)`}
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <label htmlFor="exFor" className="mb-2 block text-sm font-semibold text-slate-700">
                                        Ex/For <span className="text-red-500">*</span>
                                    </label>
                                    <select
                                        id="exFor"
                                        name="exFor"
                                        value={form.exFor}
                                        onChange={updateField}
                                        className={`w-full rounded-xl border bg-white px-4 py-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${errors.exFor ? "border-red-400" : "border-slate-200"}`}
                                    >
                                        <option value="">Select option</option>
                                        <option value="Ex">Ex</option>
                                        <option value="For">For</option>
                                    </select>
                                    {errors.exFor && <p className="mt-1 text-xs text-red-600">{errors.exFor}</p>}
                                </div>

                                <div>
                                    <label htmlFor="paymentTerms" className="mb-2 block text-sm font-semibold text-slate-700">
                                        Payment Terms <span className="text-red-500">*</span>
                                    </label>
                                    <select
                                        id="paymentTerms"
                                        name="paymentTerms"
                                        value={form.paymentTerms}
                                        onChange={updateField}
                                        className={`w-full rounded-xl border bg-white px-4 py-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${errors.paymentTerms ? "border-red-400" : "border-slate-200"}`}
                                    >
                                        <option value="">Select payment terms</option>
                                        <option value="Advance Payment">Advance Payment</option>
                                        <option value="Cash on Delivery">Cash on Delivery</option>
                                        <option value="2-3 Days">2-3 Days</option>
                                        <option value="7-10 Days">7-10 Days</option>
                                        <option value="15 Days">15 Days</option>
                                        <option value="30 Days">30 Days</option>
                                        <option value="45 Days">45 Days</option>
                                        <option value="60 Days">60 Days</option>
                                        <option value="90 Days">90 Days</option>
                                    </select>
                                    {errors.paymentTerms && <p className="mt-1 text-xs text-red-600">{errors.paymentTerms}</p>}
                                </div>

                                {/* Rate aur Freight */}
                                {fields.slice(4, 6).map((field) => {
                                    if (field.name === "freight" && form.exFor !== "For") {
                                        return null;
                                    }
                                    return (
                                        <Field
                                            key={field.name}
                                            field={field}
                                            value={form[field.name]}
                                            onChange={updateField}
                                            error={errors[field.name]}
                                        />
                                    );
                                })}
                            </div>

                            {form.exFor === "For" && (
                                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">
                                    ℹ️ <strong>Ex/For = &quot;For&quot;</strong> selected hai. Freight field nahi dikhega.
                                    Freight sirf tab dikhta hai jab <strong>&quot;Ex&quot;</strong> select karo.
                                </div>
                            )}

                            <div className="mt-5">
                                <label className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 transition hover:border-blue-300 sm:p-4">
                                    <input
                                        type="checkbox"
                                        name="gstExtra"
                                        checked={form.gstExtra}
                                        onChange={(event) =>
                                            setForm((previous) => ({
                                                ...previous,
                                                gstExtra: event.target.checked,
                                            }))
                                        }
                                        className="h-5 w-5 rounded accent-blue-700"
                                    />
                                    <span className="text-sm font-semibold text-slate-700">
                                        GST Extra
                                    </span>
                                    <span
                                        className={`sm:ml-auto rounded-full px-3 py-1 text-xs font-bold ${form.gstExtra
                                            ? "bg-emerald-100 text-emerald-700"
                                            : "bg-amber-100 text-amber-700"
                                            }`}
                                    >
                                        {form.gstExtra ? "GST Extra" : "Not specified"}
                                    </span>
                                </label>
                            </div>
                        </section>

                        <div className="border-t border-slate-100" />

                        <div>
                            <label
                                htmlFor="filledBy"
                                className="mb-2 block text-sm font-semibold text-slate-700"
                            >
                                Form Filled By <span className="text-red-500">*</span>
                            </label>

                            <input
                                id="filledBy"
                                name="filledBy"
                                type="text"
                                value={form.filledBy}
                                onChange={updateField}
                                placeholder="Enter employee name"
                                required
                                className={`w-full rounded-xl border bg-white px-4 py-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 ${errors.filledBy
                                    ? "border-red-400"
                                    : "border-slate-200"
                                    }`}
                            />

                            {errors.filledBy && (
                                <p className="mt-1 text-xs text-red-600">
                                    {errors.filledBy}
                                </p>
                            )}
                        </div>

                        <section>
                            <h3 className="mb-5 flex items-center gap-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                                    03
                                </span>
                                Broker Details
                            </h3>

                            <div className="grid gap-5 md:grid-cols-2">
                                {fields.slice(6).map((field) => (
                                    <Field
                                        key={field.name}
                                        field={field}
                                        value={form[field.name]}
                                        onChange={updateField}
                                        error={errors[field.name]}
                                    />
                                ))}
                            </div>

                            <div className="mt-6 rounded-2xl border border-dashed border-amber-200 bg-amber-50/40 p-4">
                                <p className="mb-3 text-xs font-bold uppercase tracking-wider text-amber-800">
                                    👤 Other Person Details (Optional)
                                </p>

                                <div>
                                    <label
                                        htmlFor="otherPersonName"
                                        className="mb-2 block text-sm font-semibold text-slate-700"
                                    >
                                        Other Person Name
                                    </label>
                                    <input
                                        id="otherPersonName"
                                        name="otherPersonName"
                                        type="text"
                                        value={form.otherPersonName}
                                        onChange={updateField}
                                        placeholder="Enter other person name"
                                        className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                                    />
                                </div>
                            </div>
                        </section>

                        <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-6 sm:flex-row sm:justify-end">
                            <button
                                type="button"
                                onClick={() => {
                                    setForm(initialForm);
                                    setErrors({});
                                    setSuccess("");
                                }}
                                className="rounded-xl border border-slate-200 px-6 py-3 text-sm font-bold text-slate-600 transition hover:bg-slate-50"
                            >
                                Reset Form
                            </button>

                            <button
                                type="submit"
                                className="rounded-xl bg-blue-700 px-7 py-3 text-sm font-bold text-white shadow-lg shadow-blue-700/20 transition hover:bg-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-500/20"
                            >
                                Submit Sales Order →
                            </button>
                        </div>
                    </div>
                </form>

                <p className="mt-5 text-center text-xs text-slate-400">
                    Sudha Chemicals · Sales Order Management
                </p>
            </div>
        </main>
    );
}
