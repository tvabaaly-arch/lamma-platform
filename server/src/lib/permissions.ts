/*
 * Role → permission rules. One place to review who can do what.
 * Platform admins have an admin role; store staff have a store role.
 */
export type AdminRole = 'super' | 'ops' | 'finance' | 'catalog' | 'support'
export type StaffRole = 'owner' | 'manager' | 'catalog' | 'fulfilment' | 'finance'

const ALL_ADMINS: AdminRole[] = ['super', 'ops', 'finance', 'catalog', 'support']
export const ADMIN_PERMISSIONS = {
  'stats.read': ALL_ADMINS,
  'orders.read': ALL_ADMINS,
  'orders.manage': ['super', 'ops', 'support'],
  'refunds.manage': ['super', 'ops', 'finance'],
  'merchants.read': ALL_ADMINS,
  'merchants.manage': ['super', 'ops', 'catalog'],
  'applications.review': ['super', 'ops'],
  'catalog.manage': ['super', 'ops', 'catalog'],
  'users.read': ['super', 'ops', 'support'],
  'users.manage': ['super'],
  'promos.manage': ['super', 'ops'],
  'zones.manage': ['super', 'ops'],
  'audit.read': ['super', 'finance'],
  'customers.manage': ['super', 'ops', 'support'],
  'support.manage': ['super', 'ops', 'support'],
  'reviews.moderate': ['super', 'ops', 'catalog', 'support'],
  'cms.manage': ['super', 'ops', 'catalog'],
  'settings.manage': ['super'],
  'finance.read': ['super', 'finance', 'ops'],
  'finance.manage': ['super', 'finance'],
} satisfies Record<string, AdminRole[]>
export type AdminPermission = keyof typeof ADMIN_PERMISSIONS

const ALL_STAFF: StaffRole[] = ['owner', 'manager', 'catalog', 'fulfilment', 'finance']
export const STAFF_PERMISSIONS = {
  'profile.read': ALL_STAFF,
  'orders.read': ['owner', 'manager', 'fulfilment', 'finance'],
  'orders.fulfil': ['owner', 'manager', 'fulfilment'],
  'products.read': ALL_STAFF,
  'products.manage': ['owner', 'manager', 'catalog'],
  'stats.read': ['owner', 'manager', 'finance'],
  'profile.manage': ['owner', 'manager'],
  'staff.read': ['owner', 'manager'],
  'staff.manage': ['owner'],
  'returns.manage': ['owner', 'manager', 'fulfilment'],
  'promos.manage': ['owner', 'manager'],
  'finance.read': ['owner', 'manager', 'finance'],
  'reviews.reply': ['owner', 'manager'],
} satisfies Record<string, StaffRole[]>
export type StaffPermission = keyof typeof STAFF_PERMISSIONS

/** Admin permission a platform admin needs to act inside a store (X-Merchant-Id). */
export const ADMIN_AS_STORE: Record<StaffPermission, AdminPermission> = {
  'profile.read': 'merchants.read', 'orders.read': 'orders.read', 'orders.fulfil': 'orders.manage',
  'products.read': 'merchants.read', 'products.manage': 'catalog.manage', 'stats.read': 'stats.read',
  'profile.manage': 'merchants.manage', 'staff.read': 'merchants.read', 'staff.manage': 'merchants.manage',
  'returns.manage': 'orders.manage', 'promos.manage': 'promos.manage', 'finance.read': 'finance.read', 'reviews.reply': 'reviews.moderate',
}

export const adminCan = (role: AdminRole | null | undefined, p: AdminPermission) => !!role && (ADMIN_PERMISSIONS[p] as AdminRole[]).includes(role)
export const staffCan = (role: StaffRole | null | undefined, p: StaffPermission) => !!role && (STAFF_PERMISSIONS[p] as StaffRole[]).includes(role)
