import { db } from './db';
import { customers, customerConnections } from './db/schema';
import { and, eq, isNull, type SQL } from 'drizzle-orm';

// Every lookup is limited to one operator (the site's subdomain) so a guest on
// one operator's site can never find or recharge another operator's customer,
// and soft-deleted customers are never matched.
function customerScope(operatorId: string): SQL {
  return and(eq(customers.operator_id, operatorId), isNull(customers.deleted_at))!;
}

export interface GuestCustomerMatch {
  customerId: string;
  connectionId: string | null; // null = primary
  stb_number: string; // the matched connection's STB (decides its MSO)
  name: string;
  area: string;
  mobile: string;
  outstanding_balance: number;
  operator_id: string | null;
}

export async function findCustomerByStb(stbNumber: string, operatorId: string): Promise<GuestCustomerMatch | null> {
  const trimmed = stbNumber.trim();
  if (!trimmed) return null;

  const primary = await db.select().from(customers).where(and(eq(customers.stb_number, trimmed), customerScope(operatorId))).limit(1);
  if (primary.length > 0) {
    const c = primary[0];
    return {
      customerId: c.id,
      connectionId: null,
      stb_number: c.stb_number,
      name: c.name,
      area: c.area,
      mobile: c.mobile,
      outstanding_balance: c.outstanding_balance,
      operator_id: c.operator_id,
    };
  }

  const conn = await db.select().from(customerConnections).where(eq(customerConnections.stb_number, trimmed)).limit(1);
  if (conn.length > 0) {
    const cust = await db.select().from(customers).where(and(eq(customers.id, conn[0].customer_id), customerScope(operatorId))).limit(1);
    if (cust.length === 0) return null;
    return {
      customerId: cust[0].id,
      connectionId: conn[0].id,
      stb_number: conn[0].stb_number,
      name: cust[0].name,
      area: conn[0].area,
      mobile: cust[0].mobile,
      outstanding_balance: cust[0].outstanding_balance,
      operator_id: cust[0].operator_id,
    };
  }

  return null;
}

export async function findCustomerByMobile(mobile: string, operatorId: string): Promise<GuestCustomerMatch | null> {
  const trimmed = mobile.trim();
  if (!trimmed) return null;

  const match = await db.select().from(customers).where(and(eq(customers.mobile, trimmed), customerScope(operatorId))).limit(1);
  if (match.length === 0) return null;

  const c = match[0];
  return {
    customerId: c.id,
    connectionId: null, // mobile lookup always resolves to the primary connection
    stb_number: c.stb_number,
    name: c.name,
    area: c.area,
    mobile: c.mobile,
    outstanding_balance: c.outstanding_balance,
    operator_id: c.operator_id,
  };
}

// Accepts either an STB number or a 10-digit mobile number and resolves it
// to the matching customer/connection.
export async function findCustomerByStbOrMobile(identifier: string, operatorId: string): Promise<GuestCustomerMatch | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;

  const digitsOnly = /^\d{10}$/.test(trimmed);
  if (digitsOnly) {
    const byMobile = await findCustomerByMobile(trimmed, operatorId);
    if (byMobile) return byMobile;
  }

  return findCustomerByStb(trimmed, operatorId);
}

export function maskName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return name;
  return parts.map((p, i) => (i === 0 ? p : `${p[0]}.`)).join(' ');
}

export function maskMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, '');
  if (digits.length < 6) return mobile;
  return `${digits.slice(0, 2)}XXXXX${digits.slice(-3)}`;
}
