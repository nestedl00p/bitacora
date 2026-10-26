/**
 * APP_MODE=maintenance ships the fleet, downtime, readings and maintenance screens on their own,
 * before contracts and billing are in use: contracts, customers, billing, WhatsApp, the agents
 * and billing policies are hidden, and their pages redirect to Mantenimiento.
 */
export const MAINTENANCE_ONLY = process.env.APP_MODE === "maintenance";

const HIDDEN_PATHS = ["/contratos", "/clientes", "/cobros", "/copiloto", "/ajustes/politicas", "/ajustes/whatsapp", "/ajustes/asistentes"];

/** Whether a dashboard path is hidden in maintenance-only mode. */
export function isHiddenPath(pathname: string): boolean {
  return HIDDEN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
