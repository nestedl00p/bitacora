/**
 * A part's embedded stock row. The API returns it as one object (public.part_stock is a computed
 * relationship with `rows 1`), while the generated types describe a list, so this takes either.
 */
export function stockOf<T>(stock: T[] | T | null | undefined): T | undefined {
  return Array.isArray(stock) ? stock[0] : (stock ?? undefined);
}
