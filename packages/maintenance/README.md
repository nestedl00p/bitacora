# @bitacora/maintenance

Pure service-due math for hour-meter readings. No database: the dashboard and jobs call `dueForMachine` with the rows they already loaded.

```ts
import { dueForMachine, readingFlags, suggestShiftKind } from "@bitacora/maintenance";

dueForMachine(machine, schedules, services, readings, Date.now());
// [{ name, nextDue, remaining, status: "ok" | "due_soon" | "overdue", estimatedDays }]
```

A machine with its own schedules uses those instead of its category's. `next_due` is last service (or the first reading) plus the interval. Recording a service is a new `maintenance_events` row; this package only reads it.

```bash
npm test
npm run typecheck
```
