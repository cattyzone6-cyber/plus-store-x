// Support admins' permissions. The owner can do everything; a support admin uses the
// role defaults unless the owner ticked/unticked flags on the Admins page.

export const PERMISSIONS = ['deliver', 'approve_payments', 'tickets', 'stock', 'catalog', 'users_message', 'broadcasts'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** What a support admin may do when the owner has not changed anything (today's behaviour). */
export const SUPPORT_DEFAULTS: Record<Permission, boolean> = {
  deliver: true,
  approve_payments: true,
  tickets: true,
  stock: true,
  catalog: true,
  users_message: true,
  broadcasts: false,
};

export interface PermissionHolder {
  role: 'owner' | 'support';
  permissions?: Partial<Record<string, boolean>> | null;
}

export function can(admin: PermissionHolder | null | undefined, flag: Permission): boolean {
  if (!admin) return false;
  if (admin.role === 'owner') return true;
  const own = admin.permissions?.[flag];
  return typeof own === 'boolean' ? own : SUPPORT_DEFAULTS[flag];
}

/** Effective flags (for the panel). */
export function effectivePermissions(admin: PermissionHolder): Record<Permission, boolean> {
  return Object.fromEntries(PERMISSIONS.map((p) => [p, can(admin, p)])) as Record<Permission, boolean>;
}

/** Keep only known boolean flags (input from the panel). */
export function cleanPermissions(input: unknown): Partial<Record<Permission, boolean>> | null {
  if (!input || typeof input !== 'object') return null;
  const out: Partial<Record<Permission, boolean>> = {};
  for (const p of PERMISSIONS) {
    const v = (input as Record<string, unknown>)[p];
    if (typeof v === 'boolean') out[p] = v;
  }
  return Object.keys(out).length ? out : null;
}
