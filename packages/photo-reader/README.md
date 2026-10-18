# @bitacora/photo-reader

Reads the hour meter (plus lit warning lights and fuel level) from the dashboard photos operators take at the start and end of each workday. It uses Claude vision with structured output. The reading **checks** the value the operator typed and never replaces it: `verifyReading` returns `match`, `mismatch` (flag it for the owner) or `unverified` (the photo couldn't be read with confidence; never flagged).

```ts
import Anthropic from "@anthropic-ai/sdk";
import { readDashboardPhoto, verifyReading } from "@bitacora/photo-reader";

const result = await readDashboardPhoto(new Anthropic(), { data: base64Jpeg, mediaType: "image/jpeg" });
if (result.status === "ok") verifyReading(typedHours, result.reading); // "match" | "mismatch" | "unverified"
```

```bash
npm test            # verifyReading, eval scoring and label parsing (no API calls)
npm run typecheck
```

## Accuracy test

Run this on real photos before turning the check on for an org. It needs an Anthropic API key (`ANTHROPIC_API_KEY` or an `ant auth login` profile) and costs a fraction of a cent per photo on Haiku.

1. Put 30–50 real dashboard photos in `eval/photos/`. Mix machines and brands, LCD and mechanical meters, sun and shade, and a few bad ones (blurry, glare, meter out of frame).
2. Copy `eval/labels.example.csv` to `eval/labels.csv` and add one row per photo with the real reading. Read it yourself from the photo, or from the meter when the photo is too poor. Leave `hour_meter` empty when a person can't read it either.
3. Run it from the repo root:

```bash
npm run eval -w @bitacora/photo-reader
```

```bash
npm run eval -w @bitacora/photo-reader -- --model claude-sonnet-5-5 --effort low
```

Options: `--model` (default `claude-haiku-5-5`), `--effort` (`low` to `max`, default `medium`), `--limit N`, `--concurrency N` (default 4).

The test prints each miss, a summary, the cost, and PASS/FAIL against the proposed bar. Details for every photo go to `eval/results/`.

| Outcome | Meaning | Bar |
| --- | --- | --- |
| correct | Right value (within 0.1 h), or correctly gave up on an unreadable photo | ≥ 90% |
| wrong | A confident value that isn't the real one: flags an honest operator or vouches for a typo | ≤ 2% |
| unreadable | Gave up on a photo a person can read. Safe, but no help | the rest |

Images go through the same treatment as the QR page's `shrinkPhoto` (upright, at most 1600 px, JPEG 80), so the test sees what production will see.

`eval/photos/`, `eval/labels.csv` and `eval/results/` are gitignored, because they are real customer data.
