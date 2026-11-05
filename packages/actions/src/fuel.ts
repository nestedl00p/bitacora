// Fuel is stored in liters; an org may enter and read it in US gallons (orgs.fuel_unit).

export type FuelUnit = "l" | "gal";

export const LITERS_PER_GALLON = 3.785411784;

export function asFuelUnit(value: unknown): FuelUnit {
  return value === "gal" ? "gal" : "l";
}

/** An amount typed in the org's unit, as liters to store. */
export function toLiters(amount: number, unit: FuelUnit): number {
  return Math.round((unit === "gal" ? amount * LITERS_PER_GALLON : amount) * 100) / 100;
}

/** Stored liters in the org's unit, to show or to prefill a form. */
export function fromLiters(liters: number, unit: FuelUnit): number {
  return Math.round((unit === "gal" ? liters / LITERS_PER_GALLON : liters) * 100) / 100;
}

/** A rate in liters per hour, in the org's unit per hour. */
export const rateIn = fromLiters;

/** The unit's symbol, as it follows a number: "L" or "gal". */
export function fuelSymbol(unit: FuelUnit): string {
  return unit === "gal" ? "gal" : "L";
}
