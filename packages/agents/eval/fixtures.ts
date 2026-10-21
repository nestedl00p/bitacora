import type {
  CopilotData,
  CustomerAssistantData,
  CustomerBill,
  CustomerContract,
  FieldReporterData,
  FleetMachine,
  FieldPhoto,
} from "../src/index";

// One small yard, frozen at Wednesday 21 Oct 2026, 10:20 in El Salvador, that every eval runs
// against. Names and numbers are made up; the messages in the cases are written the way
// operators and customers here write them.

export const TZ = "America/El_Salvador";
export const NOW = new Date("2026-10-21T16:20:00Z");
export const ORG = "Alquileres Demo";

const local = (s: string) => new Date(`${s}:00-06:00`).toISOString();

export const MACHINES: FleetMachine[] = [
  {
    id: "m-retro1",
    name: "Retro 1",
    serial: "JCB3CX-0001",
    category: "Retroexcavadoras",
    status: "down",
    customer: null,
    openDowntime: { startedAt: local("2026-10-13T07:00"), reasonCode: "parts" },
    lastReading: { hourMeter: 5012, readAt: local("2026-10-12T17:00"), kind: "shift_end" },
    pending: [],
  },
  {
    id: "m-retro3",
    name: "Retro 3",
    serial: "CAT416-0003",
    category: "Retroexcavadoras",
    status: "rented",
    customer: "Constructora El Roble",
    openDowntime: null,
    lastReading: { hourMeter: 4262.5, readAt: local("2026-10-20T17:00"), kind: "shift_end" },
    pending: [],
  },
  {
    id: "m-retro5",
    name: "Retro 5",
    serial: "CAT416-0005",
    category: "Retroexcavadoras",
    status: "available",
    customer: null,
    openDowntime: null,
    lastReading: { hourMeter: 2100, readAt: local("2026-10-10T08:00"), kind: "manual" },
    pending: [],
  },
  {
    id: "m-compacta1",
    name: "Compactadora 1",
    serial: "BW211-0001",
    category: "Compactadoras",
    status: "rented",
    customer: "Ing. Martínez",
    openDowntime: { startedAt: local("2026-10-21T08:15"), reasonCode: "repair" },
    lastReading: { hourMeter: 1830.2, readAt: local("2026-10-21T06:50"), kind: "shift_start" },
    pending: [],
  },
  {
    id: "m-rodo2",
    name: "Rodo 2",
    serial: "CS533-0002",
    category: "Compactadoras",
    status: "rented",
    customer: "Urbanizadora Sur",
    openDowntime: null,
    lastReading: { hourMeter: 3310, readAt: local("2026-10-20T16:30"), kind: "shift_end" },
    pending: [],
  },
  {
    id: "m-exca1",
    name: "Excavadora 320",
    serial: "CAT320-0001",
    category: "Excavadoras",
    status: "rented",
    customer: "Constructora El Roble",
    openDowntime: null,
    lastReading: { hourMeter: 7744.8, readAt: local("2026-10-21T06:30"), kind: "shift_start" },
    pending: [],
  },
  {
    id: "m-mini1",
    name: "Minicargador Bobcat",
    serial: "S650-0001",
    category: "Minicargadores",
    status: "rented",
    customer: "Ing. Martínez",
    openDowntime: null,
    lastReading: null,
    pending: [],
  },
];

export function fieldData(over: Partial<Record<string, Partial<FleetMachine>>> = {}, photo: FieldPhoto | null = null): FieldReporterData {
  const machines = MACHINES.map((m) => ({ ...m, ...(over[m.id] ?? {}) }));
  return { machines: async () => machines, photo };
}

// ── El Roble, as the customer assistant sees it ───────────────────────────────
const ROBLE_CONTRACTS: CustomerContract[] = [
  {
    id: "c-roble-1",
    reference: "C-118",
    status: "active",
    startAt: local("2026-10-05T08:00"),
    endAt: null,
    machines: [
      { name: "Retro 3", onRentAt: local("2026-10-05T08:00"), offRentAt: null },
      { name: "Excavadora 320", onRentAt: local("2026-10-12T08:00"), offRentAt: null },
    ],
    billedCents: 91_530 + 214_700,
    paidCents: 50_000,
    balanceCents: 91_530 + 214_700 - 50_000,
  },
  {
    id: "c-roble-0",
    reference: "C-097",
    status: "closed",
    startAt: local("2026-08-01T08:00"),
    endAt: local("2026-08-31T17:00"),
    machines: [{ name: "Retro 5", onRentAt: local("2026-08-01T08:00"), offRentAt: local("2026-08-31T17:00") }],
    billedCents: 271_200,
    paidCents: 271_200,
    balanceCents: 0,
  },
];

const ROBLE_BILLS: CustomerBill[] = [
  {
    number: 4,
    contractId: "c-roble-1",
    periodStart: local("2026-10-12T00:00"),
    periodEnd: local("2026-10-19T00:00"),
    totalCents: 214_700,
    outstandingCents: 214_700,
    dueOn: "2026-10-26",
    status: "issued",
    lines: [
      { explanation: "Alquiler Retro 3 (12–17 oct): 1 semana × $750.00/semana", amountCents: 75_000 },
      { explanation: "Crédito Retro 3: 2.5 días por reparación (12–14 oct)", amountCents: -37_500 },
      { explanation: "Alquiler Excavadora 320 (12–17 oct): 1 semana × $1,500.00/semana", amountCents: 150_000 },
      { explanation: "Entrega en obra: $60.00", amountCents: 6_000 },
    ],
  },
  {
    number: 1,
    contractId: "c-roble-1",
    periodStart: local("2026-10-05T00:00"),
    periodEnd: local("2026-10-12T00:00"),
    totalCents: 91_530,
    outstandingCents: 41_530,
    dueOn: "2026-10-16",
    status: "issued",
    lines: [
      { explanation: "Alquiler Retro 3 (5–10 oct): 1 semana × $750.00/semana", amountCents: 75_000 },
      { explanation: "Entrega en obra: $60.00", amountCents: 6_000 },
    ],
  },
];

export const robleData: CustomerAssistantData = {
  contracts: async () => ROBLE_CONTRACTS,
  bills: async () => ROBLE_BILLS,
  downtime: async () => [
    { machine: "Retro 3", startedAt: local("2026-10-12T09:30"), endedAt: local("2026-10-14T16:00"), reasonCode: "repair", customerStatus: "confirmed" },
    { machine: "Excavadora 320", startedAt: local("2026-10-20T13:00"), endedAt: local("2026-10-20T15:30"), reasonCode: "repair", customerStatus: "pending" },
  ],
};

// ── The whole yard, as the owner copilot sees it ──────────────────────────────
export const copilotData: CopilotData = {
  machines: async () =>
    MACHINES.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      status: m.status,
      customer: m.customer,
      hourMeter: m.lastReading?.hourMeter ?? null,
      nextService:
        m.id === "m-retro1"
          ? { schedule: "Servicio 250 h", remainingHours: -12, status: "overdue" as const }
          : m.id === "m-retro3"
            ? { schedule: "Servicio 250 h", remainingHours: 7.5, status: "soon" as const }
            : m.lastReading
              ? { schedule: "Servicio 250 h", remainingHours: 120, status: "ok" as const }
              : null,
      openDowntime: m.openDowntime,
    })),
  downtime: async (from, to) =>
    [
      { machineId: "m-retro3", machine: "Retro 3", customer: "Constructora El Roble", startedAt: local("2026-10-12T09:30"), endedAt: local("2026-10-14T16:00"), reasonCode: "repair", customerStatus: "confirmed" },
      { machineId: "m-retro1", machine: "Retro 1", customer: null, startedAt: local("2026-10-13T07:00"), endedAt: null, reasonCode: "parts", customerStatus: "pending" },
      { machineId: "m-exca1", machine: "Excavadora 320", customer: "Constructora El Roble", startedAt: local("2026-10-20T13:00"), endedAt: local("2026-10-20T15:30"), reasonCode: "repair", customerStatus: "pending" },
      { machineId: "m-compacta1", machine: "Compactadora 1", customer: "Ing. Martínez", startedAt: local("2026-10-21T08:15"), endedAt: null, reasonCode: "repair", customerStatus: "pending" },
      { machineId: "m-rodo2", machine: "Rodo 2", customer: "Urbanizadora Sur", startedAt: local("2026-09-28T10:00"), endedAt: local("2026-09-28T18:00"), reasonCode: "weather", customerStatus: "confirmed" },
    ].filter((e) => Date.parse(e.startedAt) < Date.parse(to) && (e.endedAt === null || Date.parse(e.endedAt) > Date.parse(from))),
  machineLog: async (id, from) => ({
    readings:
      id === "m-retro3"
        ? [
            { readAt: local("2026-10-05T08:00"), hourMeter: 4210, kind: "shift_start" },
            { readAt: local("2026-10-05T17:00"), hourMeter: 4218, kind: "shift_end" },
            { readAt: local("2026-10-14T07:00"), hourMeter: 4254, kind: "shift_start" },
            { readAt: local("2026-10-20T17:00"), hourMeter: 4262.5, kind: "shift_end" },
          ].filter((r) => r.readAt >= from)
        : [],
    services: id === "m-retro3" ? [{ performedAt: local("2026-09-01T09:00"), hourMeter: 4020, schedule: "Servicio 250 h", notes: "En patio" }].filter((s) => s.performedAt >= from) : [],
  }),
  contracts: async (status) =>
    [
      { id: "c1", customer: "Constructora El Roble", reference: "C-118", status: "active", startAt: local("2026-10-05T08:00"), endAt: null, machines: ["Retro 3", "Excavadora 320"], billedCents: 306_230, paidCents: 50_000, balanceCents: 256_230, overdueCents: 41_530 },
      { id: "c2", customer: "Ing. Martínez", reference: null, status: "active", startAt: local("2026-10-12T07:00"), endAt: local("2026-10-24T17:00"), machines: ["Compactadora 1", "Minicargador Bobcat"], billedCents: 0, paidCents: 0, balanceCents: 0, overdueCents: 0 },
      { id: "c3", customer: "Urbanizadora Sur", reference: "C-120", status: "active", startAt: local("2026-09-15T08:00"), endAt: null, machines: ["Rodo 2"], billedCents: 362_730, paidCents: 362_730, balanceCents: 0, overdueCents: 0 },
      { id: "c0", customer: "Constructora El Roble", reference: "C-097", status: "closed", startAt: local("2026-08-01T08:00"), endAt: local("2026-08-31T17:00"), machines: ["Retro 5"], billedCents: 271_200, paidCents: 271_200, balanceCents: 0, overdueCents: 0 },
    ].filter((c) => status === "all" || c.status === "active"),
  payments: async (from, to) =>
    [
      { customer: "Constructora El Roble", amountCents: 50_000, paidAt: local("2026-10-14T12:00"), method: "transfer" },
      { customer: "Urbanizadora Sur", amountCents: 362_730, paidAt: local("2026-10-02T10:00"), method: "transfer" },
      { customer: "Constructora El Roble", amountCents: 271_200, paidAt: local("2026-09-05T09:00"), method: "cash" },
    ].filter((p) => p.paidAt >= from && p.paidAt < to),
};
