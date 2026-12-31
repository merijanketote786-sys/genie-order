import { DOC_LABEL, FORMAT_LABEL, TEMPLATE_LABEL, type DocKind, type PaperFormat, type TemplateId } from "@/lib/pos-config";

export type SectionId =
   | "business" | "pos" | "sales" | "purchases" | "inventory" | "customers" | "payments" | "taxes"
  | "numbering" | "invoices" | "printing" | "printers" | "users" | "notifications" | "backup" | "audit" | "attendance" | "advanced";

export const SECTIONS: { id: SectionId; label: string; keywords: string; group?: string; hint?: string }[] = [
  { id: "business", label: "Business", keywords: "business name logo address phone email website ntn gst tax id currency", group: "Shop", hint: "Shop name, logo, address and contact details on every print" },
  { id: "numbering", label: "Document Numbering", keywords: "numbering serial number prefix invoice number estimate quotation purchase order return next number start digits", group: "Shop", hint: "Prefix and next serial number for invoices, estimates, returns, purchases and purchase orders" },
  { id: "pos", label: "POS", keywords: "pos billing barcode scanner search grid shortcuts keyboard cart", group: "Billing & Sales", hint: "Billing screen behaviour, scanner and scale barcodes" },
  { id: "sales", label: "Sales", keywords: "sales credit udhaar discount cashier limit invoice numbering confirmation pdf after sale customer", group: "Billing & Sales", hint: "Invoices, estimates, returns and D-O: credit, discount and barcode on print" },
  { id: "purchases", label: "Purchases", keywords: "purchase numbering prefix supplier", group: "Purchases & Stock", hint: "Purchases, purchase orders and returns" },
  { id: "inventory", label: "Inventory", keywords: "inventory stock negative low stock unit fractional decimal barcode out of stock", group: "Purchases & Stock", hint: "Stock, units, low-stock alerts and stock transfer print" },
   { id: "customers", label: "Parties", keywords: "customer supplier party phone credit limit reminder opening balance payable ledger", group: "Parties", hint: "Customers and suppliers, credit limits and import" },
  { id: "payments", label: "Payments", keywords: "payment method cash card bank jazzcash easypaisa credit custom default", group: "Billing & Sales", hint: "Payment methods shown at billing" },
  { id: "taxes", label: "Taxes", keywords: "tax gst sales tax inclusive exclusive rate percentage", group: "Billing & Sales", hint: "Tax rates and inclusive / exclusive pricing" },
  { id: "invoices", label: "Invoices", keywords: "invoice template fields logo signature terms footer columns sku barcode discount tax show hide", group: "Printing", hint: "Which fields and columns appear on printed documents" },
  { id: "printing", label: "Printing", keywords: "print printing paper a4 a5 58mm 80mm thermal custom margin font copies auto print preview template design", group: "Printing", hint: "Paper size, design, fonts and print behaviour" },
  { id: "printers", label: "Printers", keywords: "printer printers default test print thermal a4 a5 silent desktop", group: "Printing", hint: "Connected printers and defaults" },
  { id: "users", label: "Users & Permissions", keywords: "user staff role permission pin manager cashier salesman", group: "Staff", hint: "Staff accounts, roles and permissions" },
  { id: "notifications", label: "Notifications", keywords: "notification alert low stock reminder credit limit sync failed printer error", group: "System", hint: "Which alerts you receive" },
  { id: "backup", label: "Backup & Data", keywords: "backup google drive automatic daily weekly monthly export csv excel data import products customers sales", group: "System", hint: "Export and import your data" },
  { id: "audit", label: "Audit Logs", keywords: "audit log history reprint cancellation settings change price discount", group: "System", hint: "History of important changes" },
  { id: "attendance", label: "Attendance & Salary", keywords: "attendance biometric machine zkteco fingerprint face labour staff salary wages daily weekly monthly half day leave usb wifi expense", group: "Staff", hint: "Attendance machines, labour and salary" },
  { id: "advanced", label: "Advanced", keywords: "advanced decimal precision timezone date format time currency formatting api session", group: "System", hint: "Date, time, decimals and technical status" },
];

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
};

const fmtOpts = (Object.keys(FORMAT_LABEL) as PaperFormat[]).map((f) => ({ v: f, l: FORMAT_LABEL[f] }));
const tplOpts = (Object.keys(TEMPLATE_LABEL) as TemplateId[]).map((t) => ({ v: t, l: TEMPLATE_LABEL[t] }));
const behOpts = [{ v: "auto", l: "Print directly" }, { v: "ask", l: "Preview / ask first" }, { v: "never", l: "Do not print" }];

export const FIELDS: Field[] = [
  // Per-page product barcode on print/PDF
  { s: "sales", path: "printing.barcode.sale", label: "Show product barcode on sales invoice print/PDF", type: "bool", def: false },
  { s: "sales", path: "printing.barcode.quotation", label: "Show product barcode on estimate print/PDF", type: "bool", def: false },
  { s: "sales", path: "printing.barcode.return", label: "Show product barcode on sales return print/PDF", type: "bool", def: false },
  { s: "sales", path: "printing.barcode.do", label: "Show product barcode on D-O print/PDF", type: "bool", def: false },
  { s: "sales", path: "printing.doHide.name", label: "D-O: customer name is hidden by", type: "select", options: DO_RULE_OPTIONS, def: "customer", help: "Choose which switch in the D-O popup hides this detail" },
  { s: "sales", path: "printing.doHide.phone", label: "D-O: customer phone is hidden by", type: "select", options: DO_RULE_OPTIONS, def: "customer", help: "Choose which switch in the D-O popup hides this detail" },
  { s: "sales", path: "printing.doHide.address", label: "D-O: customer address is hidden by", type: "select", options: DO_RULE_OPTIONS, def: "customer", help: "Choose which switch in the D-O popup hides this detail" },
  { s: "sales", path: "printing.doHide.city", label: "D-O: city / area is hidden by", type: "select", options: DO_RULE_OPTIONS, def: "customer", help: "Choose which switch in the D-O popup hides this detail" },
  { s: "sales", path: "printing.doHide.courier", label: "D-O: courier service is hidden by", type: "select", options: DO_RULE_OPTIONS, def: "delivery", help: "Choose which switch in the D-O popup hides this detail" },
  { s: "sales", path: "printing.doHide.adda", label: "D-O: goods adda is hidden by", type: "select", options: DO_RULE_OPTIONS, def: "delivery", help: "Choose which switch in the D-O popup hides this detail" },
  { s: "purchases", path: "printing.barcode.purchase", label: "Show product barcode on purchase / purchase order print/PDF", type: "bool", def: false },
  { s: "purchases", path: "printing.barcode.purchase_return", label: "Show product barcode on purchase return print/PDF", type: "bool", def: false },
  { s: "inventory", path: "printing.barcode.transfer", label: "Show product barcode on stock transfer print/PDF", type: "bool", def: false },
  // Business
  { s: "business", path: "business.name", label: "Business name (on print)", type: "text", placeholder: "HB Chemicals Pakistan" },
  { s: "business", path: "business.address", label: "Address", type: "textarea" },
  { s: "business", path: "business.phone", label: "Phone", type: "text" },
  { s: "business", path: "business.email", label: "Email", type: "text" },
  { s: "business", path: "business.website", label: "Website", type: "text" },
  { s: "business", path: "business.taxId", label: "Tax registration number", type: "text" },
  { s: "business", path: "business.currencySymbol", label: "Currency symbol (on print)", type: "text", placeholder: "Rs", danger: "Changing the currency symbol will print the new symbol on new invoices and receipts. Amounts on old records will not change." },

  // POS
  { s: "pos", path: "pos.autoFocusSearch", label: "Auto-focus search box", type: "bool", def: true, help: "After a sale, cursor jumps straight to product search" },
  { s: "pos", path: "pos.scanAutoAdd", label: "Add scanned product straight to cart", type: "bool", def: true, help: "Scanning again = quantity +1" },
  { s: "pos", path: "pos.showGrid", label: "Show product shortcut grid by default", type: "bool", def: false },
  { s: "pos", path: "pos.showOnlineRates", label: "Online rates switch on billing screen", type: "bool", def: true, help: "Off: the switch is hidden and bills use regular rates" },
  { s: "pos", path: "pos.showCreditTax", label: "Credit / COD tax switch on billing screen", type: "bool", def: true, help: "Off: the tax box is hidden and not charged on new bills" },
  { s: "pos", path: "pos.shortcuts", label: "Keyboard shortcuts (F2/F4/F8/F9/F10)", type: "bool", def: true },
  { s: "pos", path: "pos.weightBarcode.enabled", label: "Weight-embedded scale barcodes", type: "bool", def: false },
  { s: "pos", path: "pos.weightBarcode.prefix", label: "Scale barcode prefix", type: "text" },
  { s: "pos", path: "pos.weightBarcode.productDigits", label: "Product code digits", type: "number", min: 1, max: 8, step: 1, def: 5 },
  { s: "pos", path: "pos.weightBarcode.weightDigits", label: "Weight digits", type: "number", min: 1, max: 8, step: 1, def: 5 },
  { s: "pos", path: "pos.weightBarcode.decimals", label: "Encoded weight decimal places", type: "number", min: 0, max: 6, step: 1, def: 3 },
  { s: "pos", path: "pos.weightBarcode.unit", label: "Scale weight unit", type: "select", options: [{ v: "kg", l: "Kilograms (kg)" }, { v: "g", l: "Grams (g)" }, { v: "lb", l: "Pounds (lb)" }], def: "kg" },
  { s: "pos", path: "pos.weightBarcode.checkDigit", label: "Validate EAN-13 check digit", type: "bool", def: true },
  { s: "pos", path: "sales.keepCustomerAfterSale", label: "Keep customer after sale", type: "bool", def: false, help: "Off = a new bill (New Sale) after every sale" },

  // Sales
  { s: "sales", path: "sales.requireCustomerForCredit", label: "Customer required for credit / udhaar sale", type: "bool", def: true, help: "Checked on the server" },
  { s: "sales", path: "sales.enforceCreditLimit", label: "Strictly enforce credit limit", type: "bool", def: false, help: "Bills will not save if credit exceeds the limit (server check)", danger: "Turning this on will block new credit for customers whose outstanding balance already exceeds their limit." },
  { s: "sales", path: "sales.maxCashierDiscountPct", label: "Cashier/Salesman max discount %", type: "number", min: 0, max: 100, nullable: true, placeholder: "No limit", help: "Not applicable to Admin/Manager. Checked on the server." },
  { s: "sales", path: "sales.defaultRateType", label: "Default price level", type: "select", options: [{ v: "sale", l: "Sale price" }, { v: "p100", l: "Staff 100g" }, { v: "p250", l: "Staff 250g" }, { v: "p500", l: "Staff 500g" }], def: "sale" },
  { s: "sales", path: "sales.confirmBeforeSave", label: "Confirm before saving bill", type: "bool", def: false },
  { s: "sales", path: "sales.autoPdf", label: "Auto-download PDF after sale", type: "bool", def: false },

  // Purchases
  // Numbering
  { s: "numbering", path: "numbering.salePrefix", label: "Invoice number prefix", type: "text", placeholder: "INV-", help: "Applies only to new bills. Old numbers never change.", danger: "Changing the invoice prefix will only affect NEW invoices. Old invoice numbers will not change at all." },
  { s: "numbering", path: "numbering.quotePrefix", label: "Estimate prefix", type: "text", placeholder: "QT-" },
  { s: "numbering", path: "numbering.returnPrefix", label: "Sales return prefix", type: "text", placeholder: "SR-" },
  { s: "numbering", path: "numbering.purchasePrefix", label: "Purchase prefix", type: "text", placeholder: "PUR-" },
  { s: "numbering", path: "numbering.purchaseReturnPrefix", label: "Purchase return prefix", type: "text", placeholder: "PR-" },
  { s: "numbering", path: "numbering.purchaseOrderPrefix", label: "Purchase order prefix", type: "text", placeholder: "PO-" },
  { s: "numbering", path: "numbering.digits", label: "Digits in manual serial number", type: "number", min: 1, max: 10, def: 5, help: "Used only for document types where you set a manual next number below. 5 = INV-00001" },

  // Inventory
  { s: "inventory", path: "inventory.trackStock", label: "Stock tracking", type: "bool", def: true, danger: "Turning off stock tracking means stock will NOT increase/decrease on sale/purchase until you turn it back on. Current stock will not change." },
  { s: "inventory", path: "inventory.allowNegativeStock", label: "Allow negative stock (sell more than in stock)", type: "bool", def: true, help: "Stock 0 hone par bhi sale/manufacturing nahi rukti — stock minus mein jata hai aur red mein dikhta hai" },
  { s: "inventory", path: "inventory.warnOutOfStock", label: "Show warning on out-of-stock", type: "bool", def: true },
  { s: "inventory", path: "inventory.lowStockThreshold", label: "Low-stock level (default)", type: "number", min: 0, max: 1e6, def: 5 },
  { s: "inventory", path: "inventory.defaultUnit", label: "Default unit", type: "text", placeholder: "kg" },
  { s: "inventory", path: "inventory.allowFractional", label: "Allow decimal quantity (e.g. 1.5 kg)", type: "bool", def: true, help: "Off = whole quantities only (server check)" },
  { s: "inventory", path: "inventory.qtyDecimals", label: "Quantity decimal precision", type: "number", min: 0, max: 3, def: 3 },

  // Customers
  { s: "customers", path: "customers.requirePhoneForCredit", label: "Phone number required for credit", type: "bool", def: false },
  { s: "customers", path: "customers.defaultCreditLimit", label: "Default credit limit for new customer", type: "number", min: 0, max: 1e9, nullable: true, placeholder: "No limit", help: "Applies to new customers created from POS" },
  { s: "customers", path: "customers.reminderText", label: "Payment reminder message", type: "textarea", placeholder: "Hello {name}, your outstanding balance is {balance}.", help: "{name}, {balance} variables" },

  // Taxes
  { s: "taxes", path: "tax.enabled", label: "Tax enabled", type: "bool", def: true, help: "Off = no tax column/option in POS" },
  { s: "taxes", path: "tax.inclusive", label: "Rates include tax (tax-inclusive)", type: "bool", def: false, danger: "With tax-inclusive on, tax will be extracted from the rate on NEW bills (total stays the same). Old bills will not change." },
  { s: "taxes", path: "tax.defaultPct", label: "Default tax % (on new item)", type: "number", min: 0, max: 100, def: 0 },
  { s: "taxes", path: "tax.registrationLabel", label: "Tax registration label", type: "text", placeholder: "VAT / GST / Sales tax ID", def: "NTN/GST" },

  // Invoices (numbers, text)
  { s: "invoices", path: "terms", label: "Terms & conditions", type: "textarea" },
  { s: "invoices", path: "receiptFooter", label: "Footer line", type: "text", placeholder: "Thank you! Please visit again." },
  { s: "invoices", path: "printing.signatureLabel", label: "Signature label", type: "text", placeholder: "Authorized signature" },


  // Notifications
  { s: "notifications", path: "notify.lowStock", label: "Low stock alert (in POS)", type: "bool", def: true },
  { s: "notifications", path: "notify.creditLimit", label: "Credit limit warning (in billing)", type: "bool", def: true },
  { s: "notifications", path: "notify.printErrors", label: "Printer error alert", type: "bool", def: true },
  { s: "notifications", path: "notify.paymentReminders", label: "Payment reminder button (in ledger)", type: "bool", def: true },

  // Advanced
  { s: "attendance", path: "attendance.enabled", label: "Enable attendance system", type: "bool", def: true, help: "Shows Attendance in the POS menu and dashboard" },
  { s: "attendance", path: "attendance.postExpenses", label: "Connect salary to Expenses", type: "bool", def: true, help: "Salary and advance payments are added to POS Expenses (category Salary) automatically" },
  { s: "advanced", path: "decimals", label: "Amount decimal places", type: "number", min: 0, max: 3, def: 2, danger: "Decimal places only affect display/print. Amounts are stored in the database with up to 2 decimal places." },
  { s: "advanced", path: "business.dateFormat", label: "Date format", type: "select", options: [{ v: "dd/mm/yyyy", l: "DD/MM/YYYY" }, { v: "mm/dd/yyyy", l: "MM/DD/YYYY" }, { v: "yyyy-mm-dd", l: "YYYY-MM-DD" }], def: "dd/mm/yyyy" },
  { s: "advanced", path: "business.timeFormat", label: "Time format", type: "select", options: [{ v: "12", l: "12 hour" }, { v: "24", l: "24 hour" }], def: "12" },
  { s: "advanced", path: "business.timezone", label: "Timezone", type: "select", options: [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), "Asia/Karachi"])].sort().map((z) => ({ v: z, l: z })), def: "Asia/Karachi" },
];

