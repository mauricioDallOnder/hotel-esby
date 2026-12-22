import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { DomainError } from "./domain";
import { isRole, roles, type Role } from "./roles";
import { z } from "zod";

const cookieName = "hotel-session";
const staffSchema = z.array(z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/), label: z.string().trim().min(1).max(80),
  role: z.enum(["employe", "direction"]), password: z.string().min(1).max(300),
})).refine(rows => new Set(rows.map(row => row.id)).size === rows.length &&
  new Set(rows.map(row => row.password)).size === rows.length &&
  rows.every(row => !isRole(row.id) && row.password !== passwordFor("direction") && row.password !== passwordFor("employe")));
function staff() {
  try { return staffSchema.parse(JSON.parse(process.env.APP_STAFF_ACCOUNTS || "[]")); }
  catch { throw new DomainError("Configuration des comptes individuels invalide.", 503); }
}
function passwordFor(role: Role) {
  return role === "direction"
    ? process.env.APP_DIRECTION_PASSWORD || process.env.APP_PASSWORD || ""
    : process.env.APP_EMPLOYEE_PASSWORD || "";
}
export function configuredRoles(): Role[] {
  return (["direction", "employe"] as const).filter(role => !!passwordFor(role) || staff().some(s => s.role === role));
}
function signature(value: string, role: Role) {
  return createHmac("sha256", passwordFor(role)).update(value).digest("hex");
}
export function loginIdentity(value: string, role: Role) {
  const matches = (password: string) => !!password && timingSafeEqual(
    Buffer.from(signature(value, role)), Buffer.from(signature(password, role)));
  const named = staff().find(s => s.role === role && matches(s.password));
  if (named) return { id: named.id };
  return matches(passwordFor(role)) ? {} : null;
}
export function passwordMatches(value: string, role: Role) {
  return !!loginIdentity(value, role);
}
export function createSessionToken(role: Role, now = Date.now(), staffId?: string) {
  if (staffId) {
    const account = staff().find(s => s.id === staffId && s.role === role);
    if (!account) throw new DomainError("Compte non configuré.", 403);
    const payload = `${role}.${now + 12 * 60 * 60 * 1000}.${account.id}`;
    return `${payload}.${createHmac("sha256", account.password).update(payload).digest("hex")}`;
  }
  if (!passwordFor(role)) throw new DomainError("Accès non configuré.", 503);
  const payload = `${role}.${now + 12 * 60 * 60 * 1000}`;
  return `${payload}.${signature(payload, role)}`;
}
export function verifySessionToken(token: string, now = Date.now()): Role | null {
  const parts = token.split(".");
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [role, expires] = parts;
  if (!isRole(role) || !/^\d+$/.test(expires) || Number(expires) <= now)
    return null;
  const key = parts.length === 4 ? staff().find(s => s.id === parts[2] && s.role === role)?.password : passwordFor(role);
  if (!key) return null;
  const expected = Buffer.from(createHmac("sha256", key).update(parts.slice(0, -1).join(".")).digest("hex"));
  const received = Buffer.from(parts[parts.length - 1]);
  return received.length === expected.length && timingSafeEqual(received, expected)
    ? role
    : null;
}
export async function sessionRole(): Promise<Role | null> {
  return verifySessionToken((await cookies()).get(cookieName)?.value || "");
}
export async function requireAuth(request: Request): Promise<Role> {
  const role = await sessionRole();
  if (!role) throw new DomainError("Connexion requise.", 401);
  if (process.env.NODE_ENV === "production") {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin)
      throw new DomainError("Origine non autorisée.", 403);
  }
  return role;
}
export async function collectiveIdentity(request: Request) {
  const role = await requireAuth(request);
  const parts = (await cookies()).get(cookieName)!.value.split(".");
  const named = parts.length === 4 ? staff().find(s => s.role === role && s.id === parts[2]) : undefined;
  if (!named && process.env.COLLECTIVE_REQUIRE_STAFF === "1")
    throw new DomainError("Utilisez votre accès individuel pour consulter la vie collective.", 403);
  return { direction: role === "direction", actor: named?.label || roles[role], actorId: named?.id || role };
}
export async function setSession(role: Role, staffId?: string) {
  (await cookies()).set(cookieName, createSessionToken(role, Date.now(), staffId), {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
}
export async function clearSession() {
  (await cookies()).delete(cookieName);
}
