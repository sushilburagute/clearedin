import {
  EstimatedCostCapSchema,
  MoneyAmountSchema,
  ProviderIdSchema,
  RequestIdSchema,
  TimestampSchema,
  UsageSchema,
  type Clock,
  type MoneyAmount,
  type UsageReservation,
  type UsageSnapshot,
  type UsageStore,
} from '@clearedin/contracts';
import { StorageError, USAGE_KEY, object, type StorageContext } from './core';

interface Entry extends UsageReservation {
  reconciled: boolean;
}
interface Ledger {
  schemaVersion: 1;
  timeZone: string;
  highWater: number;
  entries: Entry[];
}

// The broker is the only writer. Facades sharing its serialized queue must
// also share the same validated ledger. A new worker always loads from disk.
const ledgers = new WeakMap<StorageContext, Ledger>();

export async function clearUsage(context: StorageContext) {
  ledgers.delete(context);
  await context.local.remove(USAGE_KEY);
}

// A ledger uses one time zone for every entry. Keep only its formatter so a
// large ledger does not allocate an Intl formatter per validated reservation.
let calendar: { zone: string; formatter: Intl.DateTimeFormat } | undefined;
function dayAt(timestamp: number, timeZone: string): string {
  if (calendar?.zone !== timeZone) {
    calendar = {
      zone: timeZone,
      formatter: new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }),
    };
  }
  const parts = calendar.formatter.formatToParts(timestamp);
  const part = (type: string) =>
    parts.find((entry) => entry.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function previousDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
}
function resetAt(now: number, timeZone: string): number {
  const day = dayAt(now, timeZone);
  // Find the next calendar boundary, including 23/25-hour daylight-saving days.
  let lower = now;
  let upper = now + 36 * 3_600_000;
  while (upper - lower > 1) {
    const middle = Math.floor((upper + lower) / 2);
    if (dayAt(middle, timeZone) > day) upper = middle;
    else lower = middle;
  }
  return upper;
}
function money(value: unknown): MoneyAmount | null {
  if (value === null) return null;
  const parsed = MoneyAmountSchema.safeParse(value);
  if (!parsed.success) throw new StorageError('unsupported_schema');
  return parsed.data;
}
// Large histories otherwise transfer thousands of browser storage objects on
// every reservation. Keep small records readable and every write atomic.
function storedLedger(ledger: Ledger) {
  if (ledger.entries.length <= 256) return ledger;
  const entries = ledger.entries.map((entry) => [
    entry.requestId,
    entry.provider,
    entry.accountingDay,
    entry.reservedAt,
    entry.enablementGeneration,
    entry.estimatedCost,
    entry.reconciled,
  ]);
  return { ...ledger, schemaVersion: 2, entries: JSON.stringify(entries) };
}
function expandEntries(value: unknown): unknown {
  if (typeof value !== 'string') throw new StorageError('unsupported_schema');
  try {
    return JSON.parse(value);
  } catch {
    throw new StorageError('unsupported_schema');
  }
}
function parseLedger(value: unknown): Ledger {
  const record = object(value, [
    'schemaVersion',
    'timeZone',
    'highWater',
    'entries',
  ]);
  const rawEntries =
    record.schemaVersion === 2 ? expandEntries(record.entries) : record.entries;
  if (
    (record.schemaVersion !== 1 && record.schemaVersion !== 2) ||
    typeof record.timeZone !== 'string' ||
    record.timeZone.length > 64 ||
    !TimestampSchema.safeParse(record.highWater).success ||
    !Array.isArray(rawEntries) ||
    rawEntries.length > 200_000
  ) {
    throw new StorageError('unsupported_schema');
  }
  try {
    dayAt(record.highWater as number, record.timeZone);
  } catch {
    throw new StorageError('unsupported_schema');
  }
  const seen = new Set<string>();
  const entries = rawEntries.map((value): Entry => {
    if (record.schemaVersion === 2) {
      if (!Array.isArray(value) || value.length !== 7)
        throw new StorageError('unsupported_schema');
      const [
        requestId,
        provider,
        accountingDay,
        reservedAt,
        enablementGeneration,
        estimatedCost,
        reconciled,
      ] = value;
      value = {
        requestId,
        provider,
        accountingDay,
        timeZone: record.timeZone,
        reservedAt,
        enablementGeneration,
        estimatedCost,
        reconciled,
      };
    }
    const entry = object(value, [
      'requestId',
      'provider',
      'accountingDay',
      'timeZone',
      'reservedAt',
      'enablementGeneration',
      'estimatedCost',
      'reconciled',
    ]);
    if (
      !RequestIdSchema.safeParse(entry.requestId).success ||
      seen.has(entry.requestId as string) ||
      !ProviderIdSchema.safeParse(entry.provider).success ||
      !TimestampSchema.safeParse(entry.reservedAt).success ||
      !TimestampSchema.safeParse(entry.enablementGeneration).success ||
      entry.timeZone !== record.timeZone ||
      typeof entry.accountingDay !== 'string' ||
      entry.accountingDay !==
        dayAt(entry.reservedAt as number, record.timeZone as string) ||
      (entry.reservedAt as number) > (record.highWater as number) ||
      typeof entry.reconciled !== 'boolean'
    ) {
      throw new StorageError('unsupported_schema');
    }
    seen.add(entry.requestId as string);
    return {
      ...entry,
      estimatedCost: money(entry.estimatedCost),
    } as unknown as Entry;
  });
  return {
    schemaVersion: 1,
    timeZone: record.timeZone,
    highWater: record.highWater as number,
    entries,
  };
}
function total(entries: readonly Entry[]): MoneyAmount | null {
  if (entries.length === 0) return null;
  const currency = entries[0]!.estimatedCost?.currency;
  if (
    !currency ||
    entries.some((entry) => entry.estimatedCost?.currency !== currency)
  )
    return null;
  const amount = entries.reduce(
    (sum, entry) => sum + entry.estimatedCost!.amount,
    0,
  );
  return Number.isFinite(amount) ? { amount, currency } : null;
}

export function createUsageStore(
  context: StorageContext,
  clock: Pick<Clock, 'now'>,
  timeZone: string,
) {
  try {
    dayAt(0, timeZone);
  } catch {
    throw new StorageError('invalid_request');
  }
  async function load() {
    const now = clock.now();
    if (!TimestampSchema.safeParse(now).success)
      throw new StorageError('storage_unavailable');
    let ledger = ledgers.get(context);
    // Never reuse a mutation after a failed or ambiguous write.
    ledgers.delete(context);
    let changed = false;
    if (!ledger) {
      const raw = await context.local.get(USAGE_KEY);
      changed = raw === undefined || raw === null;
      ledger = changed
        ? { schemaVersion: 1, highWater: now, timeZone, entries: [] }
        : parseLedger(raw);
    }
    const before = dayAt(ledger.highWater, ledger.timeZone);
    ledger.highWater = Math.max(now, ledger.highWater);
    const day = dayAt(ledger.highWater, ledger.timeZone);
    const previous = previousDay(day);
    const size = ledger.entries.length;
    ledger.entries = ledger.entries.filter(
      (entry) => entry.accountingDay >= previous,
    );
    // Persist every day transition, including on reads. Within a day only
    // reservations and actual cost changes need a durable write.
    const current = ledger;
    async function finish(write = false) {
      if (write || changed || day !== before || size !== current.entries.length)
        await context.local.set(USAGE_KEY, storedLedger(current));
      ledgers.set(context, current);
    }
    return { ledger, day, finish };
  }
  async function readSnapshot(): Promise<UsageSnapshot> {
    const { ledger, day: accountingDay, finish } = await load();
    const entries = ledger.entries.filter(
      (entry) => entry.accountingDay === accountingDay,
    );
    await finish();
    return {
      accountingDay,
      timeZone: ledger.timeZone,
      attempts: entries.length,
      estimatedCost: total(entries),
      resetAt: resetAt(ledger.highWater, ledger.timeZone),
    };
  }
  const store: UsageStore = {
    reserve(input) {
      // Reject arbitrary extra data before it can be copied to persistent storage.
      let captured: typeof input;
      try {
        object(input, [
          'requestId',
          'provider',
          'expectedGeneration',
          'dailyRequestLimit',
          'estimatedCostCap',
          'requestCostEstimate',
        ]);
        if (
          !RequestIdSchema.safeParse(input.requestId).success ||
          !ProviderIdSchema.safeParse(input.provider).success ||
          !Number.isInteger(input.dailyRequestLimit) ||
          input.dailyRequestLimit < 1 ||
          input.dailyRequestLimit > 100_000 ||
          (input.estimatedCostCap !== null &&
            !EstimatedCostCapSchema.safeParse(input.estimatedCostCap)
              .success) ||
          (input.requestCostEstimate !== null &&
            !MoneyAmountSchema.safeParse(input.requestCostEstimate).success)
        )
          throw new StorageError('invalid_request');
        captured = {
          ...input,
          estimatedCostCap: input.estimatedCostCap
            ? { ...input.estimatedCostCap }
            : null,
          requestCostEstimate: input.requestCostEstimate
            ? { ...input.requestCostEstimate }
            : null,
        };
      } catch {
        return Promise.resolve({
          accepted: false,
          error: { code: 'invalid_request', retryable: false },
        } as const);
      }
      return context.run(async () => {
        try {
          await context.checkGeneration(captured.expectedGeneration);
        } catch (error) {
          if (error instanceof StorageError && error.code === 'cancelled')
            return {
              accepted: false,
              error: { code: 'cancelled', retryable: false },
            } as const;
          throw error;
        }
        const { ledger, day, finish } = await load();
        const today = ledger.entries.filter(
          (entry) => entry.accountingDay === day,
        );
        // Refusals add no entry. finish still persists day transitions so a
        // clock rollback cannot cause a second reset after a worker restart.
        if (
          ledger.entries.some((entry) => entry.requestId === captured.requestId)
        ) {
          await finish();
          return {
            accepted: false,
            error: { code: 'invalid_request', retryable: false },
          } as const;
        }
        if (today.length >= captured.dailyRequestLimit) {
          await finish();
          return {
            accepted: false,
            error: { code: 'daily_limit', retryable: false },
          } as const;
        }
        const cap = captured.estimatedCostCap;
        const estimate = captured.requestCostEstimate;
        const used = cap && total(today);
        if (
          cap &&
          (!estimate ||
            estimate.currency !== cap.currency ||
            (today.length > 0 && (!used || used.currency !== cap.currency)) ||
            estimate.amount + (used?.amount ?? 0) > cap.amount)
        ) {
          await finish();
          return {
            accepted: false,
            error: { code: 'estimated_cost_limit', retryable: false },
          } as const;
        }
        const reservation: UsageReservation = {
          requestId: captured.requestId,
          provider: captured.provider,
          accountingDay: day,
          timeZone: ledger.timeZone,
          reservedAt: ledger.highWater,
          enablementGeneration: captured.expectedGeneration,
          estimatedCost: estimate,
        };
        ledger.entries.push({ ...reservation, reconciled: false });
        await finish(true); // Dispatch is permitted only after this resolves.
        return {
          accepted: true,
          reservation: structuredClone(reservation),
        } as const;
      });
    },
    reconcile(requestId, usage, expectedGeneration) {
      if (!RequestIdSchema.safeParse(requestId).success)
        return Promise.reject(new StorageError('invalid_request'));
      const parsed = usage === null ? null : UsageSchema.safeParse(usage);
      if (parsed && !parsed.success)
        return Promise.reject(new StorageError('invalid_request'));
      const reported = parsed?.data;
      return context.run(async () => {
        await context.checkGeneration(expectedGeneration);
        const { ledger, finish } = await load();
        const entry = ledger.entries.find(
          (candidate) => candidate.requestId === requestId,
        );
        if (entry && entry.enablementGeneration !== expectedGeneration)
          throw new StorageError('cancelled');
        if (
          entry &&
          !entry.reconciled &&
          reported?.estimatedCost !== undefined &&
          reported.currency !== undefined
        ) {
          // Explicit complete reported cost can settle an upper bound. Token-only,
          // failed, cancelled, or unknown outcomes retain the original reservation.
          if (
            entry.estimatedCost &&
            entry.estimatedCost.currency !== reported.currency
          ) {
            entry.estimatedCost = null; // Currency conversion is never inferred.
          } else
            entry.estimatedCost = {
              amount: reported.estimatedCost,
              currency: reported.currency,
            };
          entry.reconciled = true;
          return finish(true);
        }
        await finish();
      });
    },
    read: () => context.run(readSnapshot),
    clear: (expectedGeneration) =>
      context.run(async () => {
        await context.checkGeneration(expectedGeneration);
        await clearUsage(context);
      }),
  };
  return { store, readSnapshot };
}
