import 'server-only';
import type { ShippingZone } from '@/generated/prisma/client';
import { db } from './db';
import { HttpError } from './http';

/** The ten provinces and three territories, as Canada Post writes them. */
export const PROVINCES = [
  'Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador',
  'Northwest Territories', 'Nova Scotia', 'Nunavut', 'Ontario', 'Prince Edward Island',
  'Quebec', 'Saskatchewan', 'Yukon',
];

/** Province abbreviations, so "ON" in an address still matches "Ontario". */
const PROVINCE_CODES: Record<string, string> = {
  ab: 'Alberta', bc: 'British Columbia', mb: 'Manitoba', nb: 'New Brunswick',
  nl: 'Newfoundland and Labrador', nt: 'Northwest Territories', ns: 'Nova Scotia',
  nu: 'Nunavut', on: 'Ontario', pe: 'Prince Edward Island', qc: 'Quebec',
  sk: 'Saskatchewan', yt: 'Yukon',
};

const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "ON" and "Ontario" both become "ontario", so either spelling matches a zone. */
const normaliseProvince = (s: string) => {
  const c = clean(s);
  return clean(PROVINCE_CODES[c] ?? s);
};

/**
 * A Canadian postal code as a prefix can be matched against: upper case, no
 * spaces or dashes. "k1a 0b1" becomes "K1A0B1", whose first three characters
 * are its FSA (forward sortation area) — the part that names a delivery area.
 * Letters are kept: stripping them would turn K1A 0B1 and M5V 3L9 into "101"
 * and "539", which match nothing meaningful.
 */
export const normalisePostcode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Splits "K1A, M5V V6B" into ["K1A", "M5V", "V6B"]: no separators, no repeats. */
export const parsePostcodePrefixes = (raw: string) =>
  [...new Set(raw.split(/[\s,]+/).map(normalisePostcode).filter(Boolean))];

/**
 * Picks the zone for an address:
 * 1. the zone with the longest postal-code prefix the address starts with,
 * 2. else a zone that lists the shopper's province,
 * 3. else a catch-all zone (no prefixes and no provinces).
 * Ties go to the higher priority. Returns null when no zone covers the address.
 */
export function matchZone(zones: ShippingZone[], postcode: string, state: string) {
  const pin = normalisePostcode(postcode);
  const byPriority = (a: ShippingZone, b: ShippingZone) => b.priority - a.priority;

  let best: { zone: ShippingZone; length: number } | null = null;
  for (const zone of [...zones].sort(byPriority)) {
    for (const prefix of zone.pinPrefixes) {
      if (pin.startsWith(prefix) && (!best || prefix.length > best.length)) best = { zone, length: prefix.length };
    }
  }
  if (best) return best.zone;

  const wanted = normaliseProvince(state);
  const byState = zones.filter((z) => wanted && z.states.some((s) => normaliseProvince(s) === wanted)).sort(byPriority)[0];
  if (byState) return byState;

  return zones.filter((z) => z.pinPrefixes.length === 0 && z.states.length === 0).sort(byPriority)[0] ?? null;
}

export type ShippingQuote = { cost: number; zone: string | null; minDays: number | null; maxDays: number | null };

/**
 * Prices delivery for an order worth `orderTotal` cents (after any discount).
 * With no active zones, delivery is free everywhere. With zones set up, an
 * address no zone covers can't be delivered to.
 */
export async function quoteShipping(postcode: string, state: string, orderTotal: number): Promise<ShippingQuote> {
  const zones = await db.shippingZone.findMany({ where: { active: true } });
  if (zones.length === 0) return { cost: 0, zone: null, minDays: null, maxDays: null };

  const zone = matchZone(zones, postcode, state);
  if (!zone) throw new HttpError(400, 'Sorry, we don’t deliver to this postal code yet. Please check it, or contact us for help.');
  const free = zone.freeAbove != null && orderTotal >= zone.freeAbove;
  return { cost: free ? 0 : zone.rate, zone: zone.name, minDays: zone.minDays, maxDays: zone.maxDays };
}

export const deliveryDays = (min: number, max: number) => (min === max ? `${min} days` : `${min}–${max} days`);
