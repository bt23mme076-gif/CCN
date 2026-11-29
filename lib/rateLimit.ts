import type { NextRequest } from 'next/server';

// Fixed-window counter kept in this server instance's memory. It is a speed
// bump, not a hard guarantee: on serverless hosts each warm instance keeps its
// own counts and a cold start resets them. Enough to stop a single script from
// walking all 10,000 PINs or scraping customer names quickly; move the store
// to Redis/Postgres if a stricter, global limit is ever needed.
type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweep = 0;

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, b] of buckets) if (b.resetAt <= now) buckets.delete(key);
}

export interface RateLimitResult {
  ok: boolean;
  retryAfterSec: number;
}

// Records one hit against `key` and reports whether it is still within `limit`
// hits per `windowMs`.
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  sweep(now);
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  return { ok: b.count <= limit, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
}

// Checks `key` without recording a hit.
export function isRateLimited(key: string, limit: number): RateLimitResult {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) return { ok: true, retryAfterSec: 0 };
  return { ok: b.count < limit, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
}

export function resetRateLimit(key: string) {
  buckets.delete(key);
}

export function clientIp(request: NextRequest): string {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    'unknown'
  );
}
