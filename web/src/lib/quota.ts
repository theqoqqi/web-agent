export interface QuotaBucket {
    remainingFraction: number;
    resetTime: string;
    resetInSeconds: number;
}

export interface QuotaSnapshot {
    fetchedAt: number;
    email?: string;
    model?: string;
    buckets: Record<string, QuotaBucket>;
}

export type QuotaPoolKey = "gemini" | "3p";

export interface QuotaPoolBuckets {
    fiveHour: QuotaBucket | null;
    weekly: QuotaBucket | null;
}

export function resolveDefaultQuotaPool(modelId: string | null | undefined): QuotaPoolKey {
    if (!modelId) {
        return "gemini";
    }

    const normalized = modelId.toLowerCase();
    if (normalized.includes("claude") || normalized.includes("gpt")) {
        return "3p";
    }

    return "gemini";
}

export function getQuotaPoolBuckets(
    snapshot: QuotaSnapshot | null,
    pool: QuotaPoolKey,
): QuotaPoolBuckets {
    if (!snapshot) {
        return {
            fiveHour: null,
            weekly: null,
        };
    }

    const prefix = pool === "3p" ? "3p" : "gemini";
    return {
        fiveHour: snapshot.buckets[`${prefix}-5h`] ?? null,
        weekly: snapshot.buckets[`${prefix}-weekly`] ?? null,
    };
}

export function hasQuotaPool(snapshot: QuotaSnapshot | null, pool: QuotaPoolKey): boolean {
    const buckets = getQuotaPoolBuckets(snapshot, pool);
    return buckets.fiveHour !== null || buckets.weekly !== null;
}

export function formatQuotaPercent(remainingFraction: number): number {
    if (!Number.isFinite(remainingFraction)) {
        return 0;
    }

    return Math.max(0, Math.min(100, Math.round(remainingFraction * 100)));
}

export function formatResetCountdown(bucket: QuotaBucket, nowMs: number = Date.now()): string {
    const parsedResetMs = Date.parse(bucket.resetTime);
    let remainingSeconds: number;

    if (Number.isFinite(parsedResetMs)) {
        remainingSeconds = Math.max(0, Math.floor((parsedResetMs - nowMs) / 1000));
    } else {
        remainingSeconds = Math.max(0, Math.floor(bucket.resetInSeconds));
    }

    if (remainingSeconds <= 0) {
        return "сброс сейчас";
    }

    if (remainingSeconds < 60) {
        return "через <1м";
    }

    const totalMinutes = Math.floor(remainingSeconds / 60);
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const minutes = totalMinutes % 60;

    if (days > 0) {
        return hours > 0 ? `через ${days}д ${hours}ч` : `через ${days}д`;
    }

    if (hours > 0) {
        return minutes > 0 ? `через ${hours}ч ${minutes}м` : `через ${hours}ч`;
    }

    return `через ${minutes}м`;
}
