export const ERP_MODULES = [
  { id: 'tenders-supply', title: 'Supply Management', description: 'Stage 3 supply bills and receipts', href: '/tenders/supply', icon: '🚛', color: 'from-emerald-500 to-teal-400', roles: ['admin', 'staff'], group: 'Operations', active: true },
  { id: 'tenders-awarded', title: 'Awarded Tenders / PO', description: 'Stage 2 contracts and security deposits', href: '/tenders/awarded', icon: '📑', color: 'from-blue-500 to-indigo-400', roles: ['admin', 'staff'], group: 'Operations', active: true },
  { id: 'tenders', title: 'Tender Management', description: 'Manage tenders, bids and EMD', href: '/tenders', icon: '📋', color: 'from-emerald-500 to-teal-400', roles: ['admin', 'staff'], group: 'Operations', active: true },
  { id: 'transporters', title: 'Transporters', description: 'Manage transport and vehicles', href: '/transporters', icon: '🚚', color: 'from-blue-500 to-cyan-400', roles: ['admin', 'staff'], group: 'Operations', active: true },
  { id: 'freight-list', title: 'Freight List', description: 'Freight rates and routes', href: '/freight-list', icon: '🏭', color: 'from-emerald-500 to-teal-400', roles: ['admin', 'staff'], group: 'Operations', active: true },
  { id: 'customers', title: 'Customers', description: 'Customer directory', href: '/customers', icon: '👥', color: 'from-violet-500 to-purple-400', roles: ['admin', 'staff'], group: 'Sales', active: true },
  { id: 'purchase-orders', title: 'Purchases', description: 'Company purchase orders', href: '/purchase-orders', icon: '🛒', color: 'from-amber-500 to-orange-400', roles: ['admin', 'staff'], group: 'Purchases', active: true },
  { id: 'sales-orders', title: 'Sales', description: 'Customer sales orders', href: '/sales-orders', icon: '💰', color: 'from-pink-500 to-rose-400', roles: ['admin', 'staff'], group: 'Sales', active: true },
  { id: 'company-purchases', title: 'Company Purchases', description: 'Company-wise purchase analytics', href: '/company-purchases', icon: '🏢', color: 'from-cyan-500 to-blue-400', roles: ['admin', 'staff'], group: 'Reports', active: true },
  { id: 'company-sales', title: 'Company Sales', description: 'Company-wise sales analytics', href: '/company-sales', icon: '🏢', color: 'from-teal-500 to-emerald-400', roles: ['admin', 'staff'], group: 'Reports', active: true },
  { id: 'dispatch-order', title: 'Dispatch', description: 'Delivery and PDF challans', href: '/dispatch-order', icon: '📦', color: 'from-indigo-500 to-blue-400', roles: ['admin', 'staff'], group: 'Operations', active: true },
  { id: 'order-book', title: 'Order Book', description: 'Profit and loss dashboard', href: '/sheet', icon: '📊', color: 'from-rose-500 to-red-400', roles: ['admin', 'staff'], group: 'Reports', active: true },
  { id: 'inventory', title: 'Inventory', description: 'Live stock and alerts', href: '/inventory', icon: '📦', color: 'from-orange-500 to-amber-400', roles: ['admin', 'staff'], group: 'Inventory', active: true },
  { id: 'product-master', title: 'Product Master', description: 'Manage canonical products and aliases', href: '/product-master', icon: '🧪', color: 'from-violet-500 to-fuchsia-400', roles: ['admin', 'staff'], group: 'Inventory', active: true },
  { id: 'opening-balances', title: 'Opening Balances', description: 'Company and product opening stock', href: '/inventory/opening-balances', icon: '⚖️', color: 'from-amber-500 to-yellow-400', roles: ['admin', 'staff'], group: 'Inventory', active: true },
  { id: 'inventory-adjustments', title: 'Inventory Adjustments', description: 'Adjustment IN and OUT', href: '/inventory/adjustments', icon: '↕️', color: 'from-violet-500 to-indigo-400', roles: ['admin', 'staff'], group: 'Inventory', active: true },
  { id: 'monthly-closing', title: 'Monthly Closing', description: 'Generate and lock monthly inventory', href: '/inventory/monthly-closing', icon: '📅', color: 'from-sky-500 to-blue-400', roles: ['admin', 'staff'], group: 'Inventory', active: true },
  { id: 'employee-profile', title: 'Employee Profile', description: 'Manage employee details and records', href: '/employee-profile', icon: '👨‍💼', color: 'from-sky-500 to-blue-600', roles: ['admin'], group: 'Administration', active: true },
  { id: 'salary-slip', title: 'Salary Slip', description: 'Generate and manage employee salary slips', href: '/salary-slip', icon: '💳', color: 'from-emerald-500 to-green-600', roles: ['admin'], group: 'Administration', active: true },
  { id: 'travel-allowance', title: 'Travelling Allowance', description: 'Create and manage employee travelling bills', href: '/travel-allowance', icon: '✈️', color: 'from-cyan-500 to-teal-400', roles: ['admin', 'staff'], group: 'Administration', active: true },
  { id: 'users', title: 'Users', description: 'Manage staff access', href: '/users', icon: '👥', color: 'from-fuchsia-500 to-pink-400', roles: ['admin'], group: 'Administration', active: true },
];

export function visibleErpModules(role) {
  return ERP_MODULES.filter((module) =>
    module.active && module.roles.includes(role)
  );
}
