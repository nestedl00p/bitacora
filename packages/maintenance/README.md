# @bitacora/maintenance

Pure service-due math for hour-meter readings. No database: the dashboard and jobs call `dueForMachine` with the rows they already loaded.

```ts
import { dueForMachine, readingFlags, suggestShiftKind } from "@bitacora/maintenance";

dueForMachine(machine, schedules, services, readings, Date.now());
// [{ name, nextDue, remaining, status: "ok" | "due_soon" | "overdue", estimatedDays }]
```

A machine with its own schedules uses those instead of its category's. `next_due` is last service (or the first reading) plus the interval. Recording a service is a new `maintenance_events` row; this package only reads it.

Machine costs (`src/costs.ts`): `repairDurability` (hours and days each repair held until the machine's next one), `fuelRates` and `averageFuelRate` (liters per hour between fills, full tank each time), and `yearSummary` (income against service, repair, parts and fuel costs per machine for a calendar year in the org's time zone).

```bash
npm test
npm run typecheck
```
