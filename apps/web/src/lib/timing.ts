import "server-only";

/*
  Server timing for finding where page time goes. Each step logs one line, like
  `[timing] atencion 182ms (0:21 1:150 2:33)`, which Vercel → Logs shows under the request.
  Temporary: remove once the slow steps are fixed.
*/

const since = (start: number) => Math.round(performance.now() - start);

/** Awaits `work` and logs how long it took. */
export async function timed<T>(label: string, work: PromiseLike<T>): Promise<T> {
  const start = performance.now();
  try {
    return await work;
  } finally {
    console.log(`[timing] ${label} ${since(start)}ms`);
  }
}

/** Promise.all that also logs when each item finished, by its position in the list. */
export async function timedAll<T extends readonly unknown[] | []>(label: string, work: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const start = performance.now();
  const done: number[] = [];
  try {
    const results = await Promise.all(
      work.map((item, i) =>
        Promise.resolve(item).then((value) => {
          done[i] = since(start);
          return value;
        }),
      ),
    );
    return results as { -readonly [K in keyof T]: Awaited<T[K]> };
  } finally {
    console.log(`[timing] ${label} ${since(start)}ms (${done.map((ms, i) => `${i}:${ms}`).join(" ")})`);
  }
}
