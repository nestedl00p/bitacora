import { describe, expect, it } from "vitest";
import { isHiddenPath } from "../src/lib/modules";

describe("isHiddenPath", () => {
  it.each([
    ["/contratos", true],
    ["/contratos/importar", true],
    ["/clientes/abc", true],
    ["/cobros", true],
    ["/copiloto", true],
    ["/ajustes/politicas/nueva", true],
    ["/ajustes/whatsapp", true],
    ["/ajustes/asistentes/x", true],
    ["/ajustes", false],
    ["/mantenimiento", false],
    ["/flota/123", false],
    ["/atencion", false],
    ["/paros/1", false],
    ["/lecturas/1", false],
    ["/contratosx", false],
  ] as const)("%s → %s", (path, hidden) => {
    expect(isHiddenPath(path)).toBe(hidden);
  });
});
