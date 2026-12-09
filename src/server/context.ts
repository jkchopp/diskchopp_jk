import type { Permission } from "@/domain/permissions";
import { ForbiddenError } from "./errors";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  roleKey: string;
  roleName: string;
  privileged: boolean;
  permissions: Permission[];
  theme: string;
  isDemo: boolean;
}

export interface Ctx {
  user: SessionUser;
}

export function can(ctx: Ctx, p: Permission): boolean {
  return ctx.user.permissions.includes(p);
}

export function canAny(ctx: Ctx, ps: Permission[]): boolean {
  return ps.some((p) => ctx.user.permissions.includes(p));
}

export function requirePerm(ctx: Ctx, p: Permission, message?: string): void {
  if (!can(ctx, p)) throw new ForbiddenError(message);
}

export function requireAny(ctx: Ctx, ps: Permission[], message?: string): void {
  if (!canAny(ctx, ps)) throw new ForbiddenError(message);
}
