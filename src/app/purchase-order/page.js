
"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import SmartProductSelector from "@/components/SmartProductSelector";

const CUSTOM_MANUFACTURERS_KEY = "sudha_custom_manufacturers";
const PENDING_PURCHASE_REQUEST_STORAGE_KEY = "sudha.purchase.pending-create.v1";
const PURCHASE_REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function hashPurchasePayload(serializedPayload) {
    const bytes = new TextEncoder().encode(serializedPayload);
    const digest = await window.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}

function createPurchaseRequestId() {
    if (window.crypto.randomUUID) return window.crypto.randomUUID();
    const bytes = window.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const units = ["L", "KG", "MT", "BAG"];

const packagingOptions = [
    "50kg can",
    "30kg can",
    "Tanker",
    "210kg drum",
    "25kg bag",
    "50kg bag",
];

const defaultManufacturers = [
    "DCM Shriram Industries Ltd.",
    "Grassim Industries Limited",
    "Meghmani Organics Limited",
    "GUJRAT ALKALIES AND CHEMICALS LIMITED (GACL)",
    "KUTCH COPPER LIMITED",
    "Atul-Indian Chemical Company",
    "Swastik Plasticizers",
    "Paradeep Phosphates Limited",
    "Lanxess-Energizing Chemistry",
    "Khaitan Chemicals and Fertilizers Limited",
    "Shreas Industries Limited",
    "TGV-SRAAC Limited Sree Rayalaseema Alkalies and Allied Chemicals Limited",
    "The Andhra Sugars Ltd.",
    "Payal Polyplast Pvt. Ltd.",
    "Accord Chemical Corportion",
];

const companyOptions = [
    {
        value: "SCC",
        label: "SUDHA CHEMICAL COMPANY",
    },
    {
        value: "SCP",
        label: "SUDHA CORE CHEMICAL PRIVATE LIMITED",
    },
    {
        value: "NAG",
        label: "M/S NIRMAL AGENCIES (GWALIOR)",
    },
    {
        value: "NAB",
        label: "NIRMAL AGENCIES (BILASPUR)",
    },
];

const manufacturerDestinations = {
    "DCM Shriram Industries Ltd.": ["Kota", "Jhagadia"],
    "Grassim Industries Limited": ["Rehla", "Renukoot", "Nagda"],
    "Khaitan Chemicals and Fertilizers Limited": [
        "Jhansi",
        "Malwan",
        "Rajnandgoan",
        "Nimrani",
    ],
};

const initialForm = {
    companyCode: "",
    manufacturerName: "",
    itemName: "",
    productId: "",
    hsnCode: "",
    packaging: "",
    qty: "",
    qtyUnit: "KG",
    actualPrice: "",
    discountType: "percent",
    discount: "0",
    billingPrice: "",
    exFor: "",
    place: "",
    supplierEmail: "",
    paymentTerms: "",
    validity: "",
    brokerName: "",
    brokerContactNumber: "",
    brokerEmail: "",
};

const inputClass =
    "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-violet-500 focus:ring-4 focus:ring-violet-500/10";

const labelClass = "mb-2 block text-sm font-semibold text-slate-700";

export default function PurchaseOrderPage() {
    const [form, setForm] = useState(initialForm);
    const [currentUserName, setCurrentUserName] = useState("");
    const [errors, setErrors] = useState({});
    const [notice, setNotice] = useState("");
    const [noticeType, setNoticeType] = useState("success");

    useEffect(() => {
        fetch("/api/purchase-orders")
            .then((res) => res.json())
            .then((data) => setCurrentUserName(data.currentUserName || ""))
            .catch(() => {});
    }, []);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const submitInFlightRef = useRef(false);
    const pendingPurchaseRequestRef = useRef(null);

    const [customManufacturers, setCustomManufacturers] = useState([]);
    const [showManufacturerDropdown, setShowManufacturerDropdown] =
        useState(false);

    const manufacturerWrapperRef = useRef(null);

    useEffect(() => {
        try {
            const saved = JSON.parse(
                localStorage.getItem(CUSTOM_MANUFACTURERS_KEY) || "[]"
            );

// eslint-disable-next-line react-hooks/set-state-in-effect -- This effect intentionally synchronizes state with an external source or route change.
            setCustomManufacturers(
                Array.isArray(saved) ? saved : []
            );
        } catch {
            setCustomManufacturers([]);
        }
    }, []);

    useEffect(() => {
        function handleClickOutside(event) {
            if (
                manufacturerWrapperRef.current &&
                !manufacturerWrapperRef.current.contains(event.target)
            ) {
                setShowManufacturerDropdown(false);
            }
        }

        document.addEventListener("mousedown", handleClickOutside);

        return () =>
            document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const allManufacturers = Array.from(
        new Set([...defaultManufacturers, ...customManufacturers])
    );

    const filteredManufacturers = allManufacturers.filter((m) =>
        m.toLowerCase().includes(form.manufacturerName.toLowerCase())
    );

    const availableDestinations = form.manufacturerName
        ? manufacturerDestinations[form.manufacturerName] || []
        : [];

    const showDestinationField = availableDestinations.length > 0;

    function updateField(event) {
        const { name, value } = event.target;

        setForm((current) => {
            const next = { ...current, [name]: value };

            if (name === "manufacturerName") {
                next.place = "";
            }

            return next;
        });

        setErrors((current) => ({
            ...current,
            [name]: "",
            ...(name === "manufacturerName" ? { place: "" } : {}),
        }));

        setNotice("");
    }

    function handleSelectManufacturer(name) {
        setForm((prev) => ({
            ...prev,
            manufacturerName: name,
            place: "",
        }));

        setErrors((prev) => ({
            ...prev,
            manufacturerName: "",
            place: "",
        }));

        setShowManufacturerDropdown(false);
    }

    function validate() {
        const next = {};

        if (!form.companyCode) {
            next.companyCode = "Please select a company.";
        }

        if (!form.manufacturerName.trim()) {
            next.manufacturerName =
                "Manufacturer/Trader name is required.";
        }

        if (!form.itemName.trim()) {
            next.itemName = "Item name is required.";
        }

        if (!form.packaging) {
            next.packaging = "Please select packaging type.";
        }

        if (
            form.qty === "" ||
            !Number.isFinite(Number(form.qty)) ||
            Number(form.qty) <= 0
        ) {
            next.qty = "Quantity must be greater than zero.";
        }

        if (
            form.actualPrice === "" ||
            !Number.isFinite(Number(form.actualPrice)) ||
            Number(form.actualPrice) < 0
        ) {
            next.actualPrice = "Enter a valid actual price.";
        }

        if (
            form.discount === "" ||
            !Number.isFinite(Number(form.discount)) ||
            Number(form.discount) < 0
        ) {
            next.discount = "Enter a valid discount.";
        }

        if (
            form.discountType === "percent" &&
            Number(form.discount) > 100
        ) {
            next.discount = "Percentage discount cannot exceed 100%.";
        }

        if (
            form.billingPrice === "" ||
            !Number.isFinite(Number(form.billingPrice)) ||
            Number(form.billingPrice) < 0
        ) {
            next.billingPrice = "Enter a valid billing price.";
        }

        if (!form.exFor) {
            next.exFor = "Please select Ex/For.";
        }

        if (showDestinationField && !form.place) {
            next.place = "Please select a destination.";
        }

        if (
            form.brokerContactNumber &&
            !/^[0-9]{10}$/.test(form.brokerContactNumber.trim())
        ) {
            next.brokerContactNumber =
                "Enter a valid 10-digit contact number.";
        }

        if (
            form.brokerEmail &&
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.brokerEmail.trim())
        ) {
            next.brokerEmail = "Enter a valid broker email.";
        }

        return next;
    }

    async function handleSubmit(event) {
        event.preventDefault();

        if (submitInFlightRef.current || isSubmitting) return;
        submitInFlightRef.current = true;

        const nextErrors = validate();

        setErrors(nextErrors);
        setNotice("");

        if (Object.keys(nextErrors).length > 0) {
            submitInFlightRef.current = false;
            window.scrollTo({
                top: 0,
                behavior: "smooth",
            });

            return;
        }

        setIsSubmitting(true);

        try {
            const newName = form.manufacturerName.trim();

            if (
                newName &&
                !defaultManufacturers.includes(newName) &&
                !customManufacturers.includes(newName)
            ) {
                const updatedCustom = [
                    ...customManufacturers,
                    newName,
                ];

                setCustomManufacturers(updatedCustom);

                localStorage.setItem(
                    CUSTOM_MANUFACTURERS_KEY,
                    JSON.stringify(updatedCustom)
                );
            }

            const now = new Date();

            const newOrder = {
                ...form,
                hsnCode: form.hsnCode.trim(),
                paymentTerms: form.paymentTerms.trim(),
                validity: form.validity.trim(),
                place: showDestinationField ? form.place : "",
                qty: Number(form.qty),
                actualPrice: Number(form.actualPrice),
                discount: Number(form.discount),
                billingPrice: Number(form.billingPrice),
                orderDate: now.toISOString().slice(0, 10),
            };

            const serializedOrder = JSON.stringify(newOrder);
            const payloadHash = await hashPurchasePayload(serializedOrder);
            let pending = pendingPurchaseRequestRef.current;
            if (!pending) {
                try {
                    pending = JSON.parse(
                        window.sessionStorage.getItem(PENDING_PURCHASE_REQUEST_STORAGE_KEY) || "null"
                    );
                } catch {
                    pending = null;
                }
            }
            if (!pending || pending.completed || pending.payloadHash !== payloadHash || !PURCHASE_REQUEST_ID_PATTERN.test(pending.requestId || "")) {
                pending = { requestId: createPurchaseRequestId(), payloadHash };
            }
            pendingPurchaseRequestRef.current = pending;
            try {
                window.sessionStorage.setItem(
                    PENDING_PURCHASE_REQUEST_STORAGE_KEY,
                    JSON.stringify(pending)
                );
            } catch {
                // The in-memory key still protects retries during this page session.
            }

            const res = await fetch("/api/purchase-orders", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Idempotency-Key": pending.requestId,
                },
                body: serializedOrder,
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(
                    data.error || "Failed to save Purchase Order."
                );
            }

            const completedPending = {
                ...pendingPurchaseRequestRef.current,
                completed: true,
            };
            pendingPurchaseRequestRef.current = completedPending;
            try {
                window.sessionStorage.setItem(
                    PENDING_PURCHASE_REQUEST_STORAGE_KEY,
                    JSON.stringify(completedPending)
                );
                window.sessionStorage.removeItem(PENDING_PURCHASE_REQUEST_STORAGE_KEY);
            } catch {
                // If storage cleanup fails, the completed flag prevents a later new submission from reusing this key.
            }

            setForm({ ...initialForm });
            setErrors({});
            setNoticeType("success");

            setNotice(
                `Purchase Order ${data.purchaseOrderNumber} saved successfully.`
            );

            window.scrollTo({
                top: 0,
                behavior: "smooth",
            });
        } catch (error) {
            console.error("Purchase Order Save Error:", error);

            setNoticeType("error");
            setNotice(error.message || "Unable to save the order.");
        } finally {
            submitInFlightRef.current = false;
            setIsSubmitting(false);
        }
    }

    function resetForm() {
        setForm({ ...initialForm });
        setErrors({});
        setNotice("");
        setShowManufacturerDropdown(false);
    }

    function field(name, label, placeholder, options = {}) {
        return (
            <div className={options.className || ""}>
                <label className={labelClass} htmlFor={name}>
                    {label}
                    {options.required && (
                        <span className="text-red-500"> *</span>
                    )}
                </label>

                {options.select ? (
                    <select
                        id={name}
                        name={name}
                        value={form[name]}
                        onChange={updateField}
                        className={`${inputClass} ${
                            errors[name] ? "border-red-400" : ""
                        }`}
                        required={options.required}
                    >
                        {options.select.map((option) => (
                            <option
                                key={option.value}
                                value={option.value}
                            >
                                {option.label}
                            </option>
                        ))}
                    </select>
                ) : (
                    <input
                        id={name}
                        name={name}
                        type={options.type || "text"}
                        min={
                            options.type === "number"
                                ? "0"
                                : undefined
                        }
                        step={
                            options.type === "number"
                                ? "any"
                                : undefined
                        }
                        value={form[name]}
                        onChange={updateField}
                        placeholder={placeholder}
                        className={`${inputClass} ${
                            errors[name] ? "border-red-400" : ""
                        }`}
                        required={options.required}
                    />
                )}

                {errors[name] && (
                    <p className="mt-1 text-xs text-red-600">
                        {errors[name]}
                    </p>
                )}
            </div>
        );
    }

    return (
        <main className="min-h-screen w-full overflow-x-clip bg-slate-100 text-slate-900">
            <header className="bg-slate-950 text-white">
                <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-6 sm:flex-row sm:items-center sm:justify-between lg:px-8">
                    <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-black shadow-lg shadow-violet-500/20">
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

                    <Link
                        href="/purchase-orders"
                        className="inline-flex items-center justify-center rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold transition hover:border-violet-400 hover:bg-slate-900"
                    >
                        View Purchase Orders
                        <span className="ml-2">→</span>
                    </Link>
                </div>
            </header>

            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
                <div className="mb-8">
                    <p className="mb-2 text-sm font-bold uppercase tracking-[0.2em] text-violet-700">
                        Procurement Management
                    </p>

                    <h1 className="text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
                        Purchase Order
                    </h1>

                    <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-500 sm:text-base">
                        Record supplier purchases, quantity, discounts in one place.
                    </p>
                </div>

                {notice && (
                    <div
                        role={noticeType === "error" ? "alert" : "status"}
                        aria-live="polite"
                        className={`mb-6 flex items-start gap-3 rounded-2xl border bg-white p-4 text-sm shadow-lg ${
                            noticeType === "error"
                                ? "border-red-200"
                                : "border-emerald-200"
                        }`}
                    >
                        <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg font-black ${
                                noticeType === "error"
                                    ? "bg-red-100 text-red-700"
                                    : "bg-emerald-100 text-emerald-700"
                            }`}
                        >
                            {noticeType === "error" ? "!" : "✓"}
                        </span>

                        <div className="min-w-0 flex-1">
                            <p
                                className={`font-bold ${
                                    noticeType === "error"
                                        ? "text-red-800"
                                        : "text-emerald-800"
                                }`}
                            >
                                {noticeType === "error"
                                    ? "Could not save"
                                    : "Purchase Order Saved"}
                            </p>

                            <p className="mt-1 break-words text-slate-600">
                                {notice}
                            </p>

                            {noticeType === "success" && (
                                <Link
                                    href="/purchase-orders"
                                    className="mt-2 inline-block font-semibold text-violet-700 underline underline-offset-2"
                                >
                                    View orders
                                </Link>
                            )}
                        </div>

                        <button
                            type="button"
                            onClick={() => setNotice("")}
                            aria-label="Dismiss notification"
                            className="rounded-lg px-2 py-1 text-lg leading-none text-slate-400 hover:bg-slate-100"
                        >
                            ×
                        </button>
                    </div>
                )}

                <form
                    onSubmit={handleSubmit}
                    noValidate
                    className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-slate-200/60"
                >
                    <div className="border-b border-slate-100 bg-gradient-to-r from-violet-50 to-white px-6 py-6 sm:px-8">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                                <h2 className="text-lg font-bold text-slate-900">
                                    Purchase Information
                                </h2>

                                <p className="mt-1 text-sm text-slate-500">
                                    Fields marked with * are required.
                                </p>
                            </div>

                            <span className="w-fit rounded-full bg-violet-100 px-3 py-1.5 text-xs font-bold text-violet-800">
                                NEW PURCHASE ORDER
                            </span>
                        </div>
                    </div>

                    <div className="space-y-8 p-4 sm:p-6 lg:p-8">
                        <section>
                            <h3 className="mb-5 flex items-center gap-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                                    01
                                </span>
                                Supplier & Item Details
                            </h3>

                            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                                {field(
                                    "companyCode",
                                    "Select Company",
                                    "Select company",
                                    {
                                        required: true,
                                        select: [
                                            {
                                                value: "",
                                                label: "Select Company",
                                            },
                                            ...companyOptions.map((company) => ({
                                                value: company.value,
                                                label: company.label,
                                            })),
                                        ],
                                    }
                                )}

                                <div
                                    className="relative"
                                    ref={manufacturerWrapperRef}
                                >
                                    <label
                                        className={labelClass}
                                        htmlFor="manufacturerName"
                                    >
                                        Name of Manufacturer/Traders
                                        <span className="text-red-500"> *</span>
                                    </label>

                                    <input
                                        id="manufacturerName"
                                        name="manufacturerName"
                                        type="text"
                                        value={form.manufacturerName}
                                        onChange={updateField}
                                        onFocus={() =>
                                            setShowManufacturerDropdown(true)
                                        }
                                        placeholder="Type or select manufacturer..."
                                        className={`${inputClass} ${
                                            errors.manufacturerName
                                                ? "border-red-400"
                                                : ""
                                        }`}
                                        autoComplete="off"
                                        required
                                    />

                                    {showManufacturerDropdown && (
                                        <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                                            {filteredManufacturers.length === 0 ? (
                                                <div className="p-3 text-sm text-slate-400">
                                                    {form.manufacturerName
                                                        ? "New name! Press Submit to save it."
                                                        : "No manufacturers saved yet. Type to add."}
                                                </div>
                                            ) : (
                                                <ul className="py-1">
                                                    {filteredManufacturers.map(
                                                        (name) => (
                                                            <li
                                                                key={name}
                                                                onClick={() =>
                                                                    handleSelectManufacturer(name)
                                                                }
                                                                className="cursor-pointer px-4 py-2 text-sm text-slate-700 hover:bg-violet-50 hover:text-violet-700"
                                                            >
                                                                {name}
                                                            </li>
                                                        )
                                                    )}
                                                </ul>
                                            )}
                                        </div>
                                    )}

                                    {errors.manufacturerName && (
                                        <p className="mt-1 text-xs text-red-600">
                                            {errors.manufacturerName}
                                        </p>
                                    )}
                                </div>

                                <SmartProductSelector key={form.itemName} name="itemName" label="Item Name" required value={form.itemName}
                                    onChange={(itemName, product) => setForm((previous) => ({
                                        ...previous,
                                        itemName,
                                        productId: product?.id || "",
                                        hsnCode: product?.hsnCode || "",
                                    }))} />

                                <div>
                                    <label
                                        className={labelClass}
                                        htmlFor="hsnCode"
                                    >
                                        HSN Code
                                    </label>

                                    <input
                                        id="hsnCode"
                                        name="hsnCode"
                                        type="text"
                                        value={form.hsnCode}
                                        onChange={updateField}
                                        placeholder="HSN Code will auto-fill"
                                        className={inputClass}
                                        maxLength={20}
                                    />

                                    <p className="mt-1 text-xs text-slate-400">
                                        Product select करने पर HSN अपने-आप आएगा।
                                    </p>
                                </div>

                                <div>
                                    <label className={labelClass}>Form Filled By</label>
                                    <input
                                        value={currentUserName}
                                        readOnly
                                        className={`${inputClass} bg-slate-100 text-slate-600`}
                                    />
                                </div>

                                {field(
                                    "packaging",
                                    "Packaging Type",
                                    "Select packaging type",
                                    {
                                        required: true,
                                        select: [
                                            {
                                                value: "",
                                                label: "Select packaging type",
                                            },
                                            ...packagingOptions.map((pack) => ({
                                                value: pack,
                                                label: pack,
                                            })),
                                        ],
                                    }
                                )}

                                <div>
                                    <label
                                        className={labelClass}
                                        htmlFor="qty"
                                    >
                                        QTY
                                        <span className="text-red-500"> *</span>
                                    </label>

                                    <div className="grid grid-cols-[minmax(0,1fr)_100px] gap-2">
                                        <input
                                            id="qty"
                                            name="qty"
                                            type="number"
                                            min="0.001"
                                            step="any"
                                            value={form.qty}
                                            onChange={updateField}
                                            placeholder="e.g. 100"
                                            className={`${inputClass} ${
                                                errors.qty
                                                    ? "border-red-400"
                                                    : ""
                                            }`}
                                        />

                                        <select
                                            name="qtyUnit"
                                            aria-label="Quantity unit"
                                            value={form.qtyUnit}
                                            onChange={updateField}
                                            className={inputClass}
                                        >
                                            {units.map((unit) => (
                                                <option key={unit} value={unit}>
                                                    {unit}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    {errors.qty && (
                                        <p className="mt-1 text-xs text-red-600">
                                            {errors.qty}
                                        </p>
                                    )}
                                </div>

                                {showDestinationField && (
                                    <div>
                                        <label
                                            className={labelClass}
                                            htmlFor="place"
                                        >
                                            Destination / Place
                                            <span className="text-red-500"> *</span>
                                        </label>

                                        <select
                                            id="place"
                                            name="place"
                                            value={form.place}
                                            onChange={updateField}
                                            className={`${inputClass} ${
                                                errors.place
                                                    ? "border-red-400"
                                                    : ""
                                            }`}
                                            required
                                        >
                                            <option value="">
                                                Select destination
                                            </option>

                                            {availableDestinations.map(
                                                (dest) => (
                                                    <option
                                                        key={dest}
                                                        value={dest}
                                                    >
                                                        📍 {dest}
                                                    </option>
                                                )
                                            )}
                                        </select>

                                        {errors.place && (
                                            <p className="mt-1 text-xs text-red-600">
                                                {errors.place}
                                            </p>
                                        )}
                                    </div>
                                )}

                                {field(
                                    "supplierEmail",
                                    "Email ID (Supplier)",
                                    "supplier@example.com",
                                    { type: "email" }
                                )}

                                {field(
                                    "exFor",
                                    "Ex/For",
                                    "Select Ex/For",
                                    {
                                        required: true,
                                        select: [
                                            {
                                                value: "",
                                                label: "Select option",
                                            },
                                            { value: "Ex", label: "Ex" },
                                            { value: "For", label: "For" },
                                        ],
                                    }
                                )}
                            </div>
                        </section>

                        <div className="border-t border-slate-100" />

                        <section>
                            <h3 className="mb-5 flex items-center gap-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
                                    02
                                </span>
                                Pricing & Discount
                            </h3>

                            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                                {field(
                                    "actualPrice",
                                    "Actual Price (₹)",
                                    "Enter actual price",
                                    {
                                        type: "number",
                                        required: true,
                                    }
                                )}

                                <div>
                                    <label
                                        className={labelClass}
                                        htmlFor="discount"
                                    >
                                        Discount
                                        <span className="text-red-500"> *</span>
                                    </label>

                                    <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-2">
                                        <input
                                            id="discount"
                                            name="discount"
                                            type="number"
                                            min="0"
                                            step="any"
                                            value={form.discount}
                                            onChange={updateField}
                                            placeholder="Enter discount"
                                            className={`${inputClass} ${
                                                errors.discount
                                                    ? "border-red-400"
                                                    : ""
                                            }`}
                                        />

                                        <select
                                            name="discountType"
                                            aria-label="Discount type"
                                            value={form.discountType}
                                            onChange={updateField}
                                            className={inputClass}
                                        >
                                            <option value="percent">
                                                Percent %
                                            </option>
                                            <option value="amount">
                                                Fixed ₹
                                            </option>
                                        </select>
                                    </div>

                                    {errors.discount && (
                                        <p className="mt-1 text-xs text-red-600">
                                            {errors.discount}
                                        </p>
                                    )}
                                </div>

                                {field(
                                    "billingPrice",
                                    "Billing Price (₹)",
                                    "Enter billing price manually",
                                    {
                                        type: "number",
                                        required: true,
                                    }
                                )}
                            </div>

                            <p className="mt-4 rounded-xl bg-blue-50 px-4 py-3 text-xs leading-5 text-blue-800">
                                Discount and Billing Price are separate fields.
                                Billing Price must be entered manually and will
                                not change automatically when you update the discount.
                            </p>
                        </section>

                        <div className="border-t border-slate-100" />

                        <section>
                            <h3 className="mb-5 flex items-center gap-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                                    03
                                </span>
                                Payment & Validity Details
                            </h3>

                            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                                <div>
                                    <label
                                        className={labelClass}
                                        htmlFor="paymentTerms"
                                    >
                                        Payment Terms
                                    </label>

                                    <textarea
                                        id="paymentTerms"
                                        name="paymentTerms"
                                        value={form.paymentTerms}
                                        onChange={updateField}
                                        placeholder="e.g. Advance 50%, Balance within 15 Days"
                                        rows={3}
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label
                                        className={labelClass}
                                        htmlFor="validity"
                                    >
                                        Validity
                                    </label>

                                    <textarea
                                        id="validity"
                                        name="validity"
                                        value={form.validity}
                                        onChange={updateField}
                                        placeholder="e.g. Valid for 30 Days from PO Date"
                                        rows={3}
                                        className={inputClass}
                                    />
                                </div>
                            </div>

                            <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-xs leading-5 text-emerald-800">
                                Payment Terms और Validity manually भरें।
                                यहाँ letters, numbers और special characters लिख सकते हैं।
                                ये fields optional हैं।
                            </p>
                        </section>

                        <div className="border-t border-slate-100" />

                        <section>
                            <h3 className="mb-5 flex items-center gap-3 text-sm font-bold uppercase tracking-wider text-slate-500">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                                    04
                                </span>
                                Broker Details
                            </h3>

                            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                                {field(
                                    "brokerName",
                                    "Broker Name",
                                    "Enter broker name"
                                )}

                                {field(
                                    "brokerContactNumber",
                                    "Contact Number (Broker)",
                                    "10-digit mobile number",
                                    { type: "tel" }
                                )}

                                {field(
                                    "brokerEmail",
                                    "Email ID (Broker)",
                                    "broker@example.com",
                                    { type: "email" }
                                )}
                            </div>
                        </section>

                        <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-6 sm:flex-row sm:justify-end">
                            <button
                                type="button"
                                onClick={resetForm}
                                disabled={isSubmitting}
                                className="rounded-xl border border-slate-200 px-6 py-3 text-sm font-bold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                Reset Form
                            </button>

                            <button
                                type="submit"
                                disabled={isSubmitting}
                                className="rounded-xl bg-violet-700 px-7 py-3 text-sm font-bold text-white shadow-lg shadow-violet-700/20 transition hover:bg-violet-800 focus:outline-none focus:ring-4 focus:ring-violet-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {isSubmitting
                                    ? "Saving Purchase Order..."
                                    : "Save Purchase Order →"}
                            </button>
                        </div>
                    </div>
                </form>

                <p className="mt-5 text-center text-xs text-slate-400">
                    Sudha Chemicals · Purchase Order Management
                </p>
            </div>
        </main>
    );
}
