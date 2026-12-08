// Waits for something that happens outside Kite, like the person answering a macOS question.

/** Resolves true as soon as `check` does, false if it hasn't by `timeoutMs`. */
export async function pollUntil(check: () => boolean, timeoutMs: number, everyMs = 500, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<boolean> {
  for (let waited = 0; ; waited += everyMs) {
    if (check()) return true;
    if (waited >= timeoutMs) return false;
    await sleep(everyMs);
  }
}
