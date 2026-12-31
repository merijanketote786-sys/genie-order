export type SectionId =
   | "business" | "pos" | "sales" | "purchases" | "inventory" | "customers" | "payments" | "taxes"
  | "numbering" | "invoices" | "printing" | "printers" | "users" | "notifications" | "backup" | "audit" | "attendance" | "advanced";

export const SECTIONS: { id: SectionId; label: string; keywords: string; group?: string; hint?: string }[] = [
  { id: "business", label: "Business", keywords: "dukan pata number business name logo address phone email website ntn gst tax id currency", group: "Shop", hint: "Shop name, logo, address and contact details on every print" },
  { id: "numbering", label: "Document Numbering", keywords: "numbering serial number prefix invoice number estimate quotation purchase order return next number start digits", group: "Shop", hint: "Prefix and next serial number for invoices, estimates, returns, purchases and purchase orders" },
  { id: "pos", label: "Billing screen", keywords: "counter dukan pos billing barcode scanner search grid shortcuts keyboard cart", group: "Billing & Sales", hint: "Billing screen behaviour, scanner and scale barcodes" },
  { id: "sales", label: "Sales", keywords: "bikri raseed sales credit udhaar discount cashier limit invoice numbering confirmation pdf after sale customer", group: "Billing & Sales", hint: "Credit rules, discount limit, saving bills and D-O privacy" },
  { id: "purchases", label: "Purchases", keywords: "khareed purchase numbering prefix supplier", group: "Purchases & Stock", hint: "Purchases, purchase orders and returns" },
  { id: "inventory", label: "Inventory", keywords: "maal inventory stock negative low stock unit fractional decimal barcode out of stock", group: "Purchases & Stock", hint: "Stock, units, low-stock alerts and stock transfer print" },
   { id: "customers", label: "Parties", keywords: "gahak khata udhaar customer supplier party phone credit limit reminder opening balance payable ledger", group: "Parties", hint: "Customers and suppliers, credit limits and import" },
  { id: "payments", label: "Payments", keywords: "paisa naqad payment method cash card bank jazzcash easypaisa credit custom default", group: "Billing & Sales", hint: "Payment methods shown at billing" },
  { id: "taxes", label: "Taxes", keywords: "tax gst sales tax inclusive exclusive rate percentage", group: "Billing & Sales", hint: "Tax rates and inclusive / exclusive pricing" },
  { id: "invoices", label: "Invoice content", keywords: "raseed bill invoice template fields logo signature terms footer columns sku barcode discount tax show hide", group: "Printing", hint: "Which fields and columns appear on printed documents" },
  { id: "printing", label: "Print design", keywords: "custom charges fields delivery fee print printing paper a4 a5 58mm 80mm thermal custom margin font copies auto print preview template design", group: "Printing", hint: "Paper size, design, fonts and your own extra lines" },
  { id: "printers", label: "Printers", keywords: "printer printers default test print thermal a4 a5 silent desktop counter windows receipt length device label", group: "Printing", hint: "Add your printers and choose what prints on each" },
  { id: "users", label: "Users & Permissions", keywords: "mulazim ijazat user staff role permission pin manager cashier salesman", group: "Staff", hint: "Staff accounts, roles and permissions" },
  { id: "notifications", label: "Notifications", keywords: "notification alert low stock reminder credit limit sync failed printer error", group: "System", hint: "Which alerts you receive" },
  { id: "backup", label: "Backup & Data", keywords: "backup google drive automatic daily weekly monthly export csv excel data import products customers sales", group: "System", hint: "Export and import your data" },
  { id: "audit", label: "Audit Logs", keywords: "audit log history reprint cancellation settings change price discount", group: "System", hint: "History of important changes" },
  { id: "attendance", label: "Attendance & Salary", keywords: "attendance biometric machine zkteco fingerprint face labour staff salary wages daily weekly monthly half day leave usb wifi expense", group: "Staff", hint: "Attendance machines, labour and salary" },
  { id: "advanced", label: "Advanced", keywords: "advanced decimal precision timezone date format time currency formatting api session", group: "System", hint: "Date, time, decimals and technical status" },
];

export const GROUPS = ["Shop", "Billing & Sales", "Purchases & Stock", "Parties", "Printing", "Staff", "System"];

const DO_RULE_OPTIONS = [{ v: "customer", l: "Print customer details switch" }, { v: "delivery", l: "Print delivery method switch" }, { v: "always", l: "Never hidden (always prints)" }];

export type Field = {
  s: SectionId;
  path: string;
  label: string;
  type: "bool" | "number" | "text" | "select" | "textarea";
  options?: { v: string; l: string }[];
  help?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  /** Show a confirmation when this changes (explains the impact) */
  danger?: string;
  nullable?: boolean;
  def?: unknown;
  /** Block (card) inside the section, see BLOCKS. */
  b: string;
  /** Short text after the box: %, digits… */
  suffix?: string;
  /** Few short options: shown as buttons side by side. */
  segment?: boolean;
  /** The box needs the full width of the card. */
  wide?: boolean;
  /** Shown only while this other switch is on. */
  when?: string;
  /** Drawn by the section's own editor (search opens the section instead). */
  custom?: boolean;
};

/** Cards of each section, in the order they are shown. Blocks without fields hold the section's own editors. */
export const BLOCKS: Record<SectionId, { id: string; title: string; hint?: string }[]> = {
  business: [
    { id: "logo", title: "How your shop looks on a bill", hint: "Updates as you type" },
    { id: "details", title: "Shop details", hint: "Printed at the top of every bill, receipt and PDF" },
    { id: "legal", title: "Tax number and currency" },
  ],
  numbering: [{ id: "series", title: "Number series", hint: "The letters before each number, and the number the next document gets. Old documents never change." }],
  pos: [
    { id: "adding", title: "Adding items" },
    { id: "screen", title: "What shows on the billing screen" },
    { id: "scale", title: "Weighing scale barcodes", hint: "For labels printed by a scale, where the weight is inside the barcode" },
  ],
  sales: [
    { id: "credit", title: "Credit (udhaar)" },
    { id: "price", title: "Discount" },
    { id: "saving", title: "When a bill is saved" },
    { id: "barcode", title: "Product barcode on print and PDF" },
    { id: "do", title: "D-O (delivery order) privacy", hint: "Choose which switch in the D-O popup hides each detail" },
  ],
  payments: [{ id: "methods", title: "Payment methods", hint: "Turn on the ones you accept. Only these show at billing." }],
  taxes: [
    { id: "basic", title: "Tax on bills" },
    { id: "rates", title: "Tax rates", hint: "The list to choose from on a product" },
  ],
  purchases: [{ id: "barcode", title: "Product barcode on print and PDF" }],
  inventory: [
    { id: "stock", title: "Stock rules" },
    { id: "units", title: "Quantity" },
    { id: "barcode", title: "Product barcode on print and PDF" },
  ],
  customers: [
    { id: "credit", title: "Credit rules" },
    { id: "reminder", title: "Payment reminder", hint: "The message sent from the Credit page" },
    { id: "import", title: "Import parties" },
  ],
  invoices: [
    { id: "show", title: "What prints on the invoice" },
    { id: "columns", title: "Item table columns" },
    { id: "text", title: "Text at the bottom" },
    { id: "again", title: "Printing a bill again" },
  ],
  printing: [{ id: "design", title: "Print design" }],
  printers: [{ id: "printers", title: "Printers" }],
  users: [{ id: "users", title: "Users" }],
  attendance: [
    { id: "basic", title: "Attendance" },
    { id: "machines", title: "Attendance machines" },
    { id: "labour", title: "Labour and staff" },
  ],
  notifications: [{ id: "alerts", title: "Alerts" }],
  backup: [{ id: "backup", title: "Backup" }],
  audit: [{ id: "log", title: "History of changes" }],
  advanced: [
    { id: "format", title: "Date, time and amounts" },
    { id: "status", title: "System status" },
  ],
};

export const FIELDS: Field[] = [
  // Per-page product barcode on print/PDF
  { s: "sales", b: "barcode", path: "printing.barcode.sale", label: "Sales invoice", type: "bool", def: false },
  { s: "sales", b: "barcode", path: "printing.barcode.quotation", label: "Estimate", type: "bool", def: false },
  { s: "sales", b: "barcode", path: "printing.barcode.return", label: "Sales return", type: "bool", def: false },
  { s: "sales", b: "barcode", path: "printing.barcode.do", label: "D-O", type: "bool", def: false },
  { s: "sales", b: "do", path: "printing.doHide.name", label: "Customer name", type: "select", options: DO_RULE_OPTIONS, def: "customer" },
  { s: "sales", b: "do", path: "printing.doHide.phone", label: "Customer phone", type: "select", options: DO_RULE_OPTIONS, def: "customer" },
  { s: "sales", b: "do", path: "printing.doHide.address", label: "Customer address", type: "select", options: DO_RULE_OPTIONS, def: "customer" },
  { s: "sales", b: "do", path: "printing.doHide.city", label: "City / area", type: "select", options: DO_RULE_OPTIONS, def: "customer" },
  { s: "sales", b: "do", path: "printing.doHide.courier", label: "Courier service", type: "select", options: DO_RULE_OPTIONS, def: "delivery" },
  { s: "sales", b: "do", path: "printing.doHide.adda", label: "Goods adda", type: "select", options: DO_RULE_OPTIONS, def: "delivery" },
  { s: "purchases", b: "barcode", path: "printing.barcode.purchase", label: "Purchase and purchase order", type: "bool", def: false },
  { s: "purchases", b: "barcode", path: "printing.barcode.purchase_return", label: "Purchase return", type: "bool", def: false },
  { s: "inventory", b: "barcode", path: "printing.barcode.transfer", label: "Stock transfer", type: "bool", def: false },
  // Business
  { s: "business", b: "details", path: "business.name", label: "Shop name", type: "text", placeholder: "HB Chemicals Pakistan" },
  { s: "business", b: "details", path: "business.address", label: "Address", type: "textarea", wide: true },
  { s: "business", b: "details", path: "business.phone", label: "Phone", type: "text" },
  { s: "business", b: "details", path: "business.email", label: "Email", type: "text" },
  { s: "business", b: "details", path: "business.website", label: "Website", type: "text" },
  { s: "business", b: "legal", path: "business.taxId", label: "Tax registration number", type: "text", help: "Printed with your shop details" },
  { s: "business", b: "legal", path: "business.currencySymbol", label: "Currency symbol", type: "text", placeholder: "Rs", danger: "Changing the currency symbol will print the new symbol on new invoices and receipts. Amounts on old records will not change.", help: "Rs, $, €…" },

  // POS
  { s: "pos", b: "adding", path: "pos.autoFocusSearch", label: "Go straight to product search", type: "bool", def: true, help: "After each sale the cursor is ready in the search box" },
  { s: "pos", b: "adding", path: "pos.scanAutoAdd", label: "Scanned product goes straight into the bill", type: "bool", def: true, help: "Scanning it again adds one more" },
  { s: "pos", b: "adding", path: "pos.showGrid", label: "Open with the product button grid", type: "bool", def: false, help: "Tap products instead of searching" },
  { s: "pos", b: "screen", path: "pos.showOnlineRates", label: "Online rates switch", type: "bool", def: true, help: "Off: the switch is hidden and bills use regular rates" },
  { s: "pos", b: "screen", path: "pos.showCreditTax", label: "Credit / COD tax switch", type: "bool", def: true, help: "Off: the tax box is hidden and not charged on new bills" },
  { s: "pos", b: "adding", path: "pos.shortcuts", label: "Keyboard shortcuts", type: "bool", def: true, help: "F2, F4, F8, F9 and F10 on a computer" },
  { s: "pos", b: "scale", path: "pos.weightBarcode.enabled", label: "Read scale barcodes", type: "bool", def: false, help: "Weight and product are filled in from one scan" },
  { s: "pos", b: "scale", path: "pos.weightBarcode.prefix", label: "Barcode starts with", type: "text", help: "1 to 4 digits, as set on the scale", when: "pos.weightBarcode.enabled" },
  { s: "pos", b: "scale", path: "pos.weightBarcode.productDigits", label: "Product code length", type: "number", min: 1, max: 8, step: 1, def: 5, when: "pos.weightBarcode.enabled" },
  { s: "pos", b: "scale", path: "pos.weightBarcode.weightDigits", label: "Weight length", type: "number", min: 1, max: 8, step: 1, def: 5, when: "pos.weightBarcode.enabled" },
  { s: "pos", b: "scale", path: "pos.weightBarcode.decimals", label: "Decimal places in the weight", type: "number", min: 0, max: 6, step: 1, def: 3, when: "pos.weightBarcode.enabled" },
  { s: "pos", b: "scale", path: "pos.weightBarcode.unit", label: "Weight unit", type: "select", options: [{ v: "kg", l: "Kilograms (kg)" }, { v: "g", l: "Grams (g)" }, { v: "lb", l: "Pounds (lb)" }], def: "kg", segment: true, when: "pos.weightBarcode.enabled" },
  { s: "pos", b: "scale", path: "pos.weightBarcode.checkDigit", label: "Check the last digit (EAN-13)", type: "bool", def: true, help: "Stops wrongly read barcodes", when: "pos.weightBarcode.enabled" },
  { s: "pos", b: "screen", path: "sales.keepCustomerAfterSale", label: "Keep the customer for the next bill", type: "bool", def: false, help: "Off: every new bill starts empty" },

  // Sales
  { s: "sales", b: "credit", path: "sales.requireCustomerForCredit", label: "Customer needed for a credit sale", type: "bool", def: true, help: "A bill on udhaar cannot be saved without a customer" },
  { s: "sales", b: "credit", path: "sales.enforceCreditLimit", label: "Stop bills over the credit limit", type: "bool", def: false, danger: "Turning this on will block new credit for customers whose outstanding balance already exceeds their limit.", help: "The bill does not save when the customer would go over the limit" },
  { s: "sales", b: "price", path: "sales.maxCashierDiscountPct", label: "Highest discount for cashier and salesman", type: "number", min: 0, max: 100, nullable: true, placeholder: "No limit", help: "Admin and Manager have no limit. Empty = no limit.", suffix: "%" },
  { s: "sales", b: "saving", path: "sales.confirmBeforeSave", label: "Ask before saving", type: "bool", def: false },
  { s: "sales", b: "saving", path: "sales.autoPdf", label: "Download the PDF after every sale", type: "bool", def: false },

  // Purchases
  // Numbering
  { s: "numbering", b: "series", path: "numbering.salePrefix", label: "Invoice number prefix", type: "text", placeholder: "INV-", help: "Applies only to new bills. Old numbers never change.", danger: "Changing the invoice prefix will only affect NEW invoices. Old invoice numbers will not change at all.", custom: true },
  { s: "numbering", b: "series", path: "numbering.quotePrefix", label: "Estimate prefix", type: "text", placeholder: "QT-", custom: true },
  { s: "numbering", b: "series", path: "numbering.returnPrefix", label: "Sales return prefix", type: "text", placeholder: "SR-", custom: true },
  { s: "numbering", b: "series", path: "numbering.purchasePrefix", label: "Purchase prefix", type: "text", placeholder: "PUR-", custom: true },
  { s: "numbering", b: "series", path: "numbering.purchaseReturnPrefix", label: "Purchase return prefix", type: "text", placeholder: "PR-", custom: true },
  { s: "numbering", b: "series", path: "numbering.purchaseOrderPrefix", label: "Purchase order prefix", type: "text", placeholder: "PO-", custom: true },
  { s: "numbering", b: "series", path: "numbering.digits", label: "Digits in manual serial number", type: "number", min: 1, max: 10, def: 5, help: "Used only for document types where you set a manual next number below. 5 = INV-00001", custom: true },

  // Inventory
  { s: "inventory", b: "stock", path: "inventory.trackStock", label: "Track stock", type: "bool", def: true, danger: "Turning off stock tracking means stock will NOT increase/decrease on sale/purchase until you turn it back on. Current stock will not change.", help: "Stock goes down on a sale and up on a purchase" },
  { s: "inventory", b: "stock", path: "inventory.allowNegativeStock", label: "Allow selling more than in stock", type: "bool", def: true, help: "The sale is not stopped. Stock goes below zero and shows in red.", when: "inventory.trackStock" },
  { s: "inventory", b: "stock", path: "inventory.warnOutOfStock", label: "Warn when an item is out of stock", type: "bool", def: true, when: "inventory.trackStock" },
  { s: "inventory", b: "stock", path: "inventory.lowStockThreshold", label: "Low-stock level", type: "number", min: 0, max: 1e6, def: 5, help: "Used for products without their own level" },
  { s: "inventory", b: "units", path: "inventory.allowFractional", label: "Allow decimal quantity", type: "bool", def: true, help: "For example 1.5 kg. Off: whole numbers only." },

  // Customers
  { s: "customers", b: "credit", path: "customers.requirePhoneForCredit", label: "Phone number needed for credit", type: "bool", def: false },
  { s: "customers", b: "credit", path: "customers.defaultCreditLimit", label: "Credit limit for a new customer", type: "number", min: 0, max: 1e9, nullable: true, placeholder: "No limit", help: "Applies to customers created from billing. Empty = no limit." },
  { s: "customers", b: "reminder", path: "customers.reminderText", label: "Message", type: "textarea", placeholder: "Hello {name}, your outstanding balance is {balance}.", help: "{name} and {balance} are filled in for each customer", wide: true },

  // Taxes
  { s: "taxes", b: "basic", path: "tax.enabled", label: "Charge tax", type: "bool", def: true, help: "Off: no tax box anywhere in billing" },
  { s: "taxes", b: "basic", path: "tax.inclusive", label: "Prices already include tax", type: "bool", def: false, danger: "With tax-inclusive on, tax will be extracted from the rate on NEW bills (total stays the same). Old bills will not change.", help: "The total stays the same and the tax is shown as part of it", when: "tax.enabled" },
  { s: "taxes", b: "basic", path: "tax.defaultPct", label: "Tax on a new item", type: "number", min: 0, max: 100, def: 0, suffix: "%", when: "tax.enabled" },
  { s: "taxes", b: "basic", path: "tax.registrationLabel", label: "Name of your tax number", type: "text", placeholder: "VAT / GST / Sales tax ID", def: "NTN/GST", help: "Printed before the number, such as NTN or GST" },

  // Invoices (numbers, text)
  { s: "invoices", b: "text", path: "terms", label: "Terms and conditions", type: "textarea", wide: true },
  { s: "invoices", b: "text", path: "receiptFooter", label: "Last line", type: "text", placeholder: "Thank you! Please visit again." },
  { s: "invoices", b: "text", path: "printing.signatureLabel", label: "Text under the signature line", type: "text", placeholder: "Authorized signature" },
  { s: "invoices", b: "again", path: "printing.markDuplicate", label: "Print DUPLICATE on the second copy", type: "bool", def: true, help: "Shows that the paper is a reprint, not a new bill. Not added to PDFs." },


  // Notifications
  { s: "notifications", b: "alerts", path: "notify.lowStock", label: "Low stock", type: "bool", def: true, help: "On the billing screen" },
  { s: "notifications", b: "alerts", path: "notify.creditLimit", label: "Customer over the credit limit", type: "bool", def: true, help: "While making a bill" },
  { s: "notifications", b: "alerts", path: "notify.printErrors", label: "Printer problem", type: "bool", def: true },
  { s: "notifications", b: "alerts", path: "notify.paymentReminders", label: "Payment reminder button", type: "bool", def: true, help: "On the Credit page" },

  // Advanced
  { s: "attendance", b: "basic", path: "attendance.enabled", label: "Attendance system", type: "bool", def: true, help: "Shows Attendance in the POS menu and dashboard" },
  { s: "attendance", b: "basic", path: "attendance.postExpenses", label: "Add salary to Expenses", type: "bool", def: true, help: "Salary and advance payments are saved as expenses (category Salary)", when: "attendance.enabled" },
  { s: "advanced", b: "format", path: "decimals", label: "Decimal places in amounts", type: "number", min: 0, max: 3, def: 2, danger: "Decimal places only affect display/print. Amounts are stored in the database with up to 2 decimal places.", segment: true },
  { s: "advanced", b: "format", path: "business.dateFormat", label: "Date format", type: "select", options: [{ v: "dd/mm/yyyy", l: "DD/MM/YYYY" }, { v: "mm/dd/yyyy", l: "MM/DD/YYYY" }, { v: "yyyy-mm-dd", l: "YYYY-MM-DD" }], def: "dd/mm/yyyy" },
  { s: "advanced", b: "format", path: "business.timeFormat", label: "Time format", type: "select", options: [{ v: "12", l: "12 hour" }, { v: "24", l: "24 hour" }], def: "12", segment: true },
  { s: "advanced", b: "format", path: "business.timezone", label: "Timezone", type: "select", options: [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), "Asia/Karachi"])].sort().map((z) => ({ v: z, l: z })), def: "Asia/Karachi" },
];

