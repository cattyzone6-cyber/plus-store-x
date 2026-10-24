import { can, type Permission } from '../../lib/permissions';
import { fail, type AdminContext } from './util';

/** 403 unless the signed-in admin may do this (owner: always; support: role defaults or owner's choice). */
export function requirePerm(c: AdminContext, flag: Permission): void {
  if (!can(c.get('admin'), flag)) fail(403, 'Not allowed for your account');
}
