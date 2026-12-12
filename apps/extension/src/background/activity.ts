import {
  SessionActivitySchema,
  type BrowserPorts,
  type CategoryId,
  type PublicStatus,
  type SessionActivity,
} from '@clearedin/contracts';

const key = 'clearedin.sessionActivity';

// Only the broker's activity queue may change these session-only aggregates.
// Never store post IDs, text, timestamps, origins or individual events.
export function createActivity(browser: BrowserPorts) {
  const area = browser.capabilities.trustedSessionStorage
    ? browser.trustedSessionStorage
    : null;
  async function read(): Promise<SessionActivity> {
    if (!area) throw new Error('storage_unavailable');
    return SessionActivitySchema.parse((await area.get(key)) ?? {});
  }
  return {
    async record(category: CategoryId, event: 'collapse' | 'mistake') {
      const counts = await read();
      const row = counts[category] ?? { collapses: 0, mistakes: 0 };
      if (event === 'collapse') ++row.collapses;
      else ++row.mistakes;
      counts[category] = row;
      await area!.set(key, SessionActivitySchema.parse(counts));
    },
    async attach(status: PublicStatus): Promise<PublicStatus> {
      try {
        const sessionActivity = await read();
        const sessionHiddenCount = Object.values(sessionActivity).reduce(
          (total, row) => total + row.collapses,
          0,
        );
        return { ...status, sessionActivity, sessionHiddenCount };
      } catch {
        // Losing optional counters must never prevent Pause or local filtering.
        return status;
      }
    },
  };
}
