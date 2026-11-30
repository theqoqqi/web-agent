import { useCallback, useEffect, useRef, useState } from "react";
import type { QuotaSnapshot } from "../lib/quota";

export interface UseQuotaState {
    snapshot: QuotaSnapshot | null;
    isLoading: boolean;
    error: string | null;
    refreshQuota: (force?: boolean) => Promise<void>;
}

export function useQuota(isGenerating: boolean): UseQuotaState {
    const [snapshot, setSnapshot] = useState<QuotaSnapshot | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const requestIdRef = useRef(0);
    const mountedRef = useRef(true);
    const prevGeneratingRef = useRef(isGenerating);

    const refreshQuota = useCallback(async (force = false) => {
        if (typeof fetch !== "function") {
            return;
        }

        const currentRequestId = requestIdRef.current + 1;
        requestIdRef.current = currentRequestId;
        setIsLoading(true);
        setError(null);

        try {
            const url = force ? "/api/quota?refresh=1" : "/api/quota";
            const response = await fetch(url, {
                cache: "no-store",
            });

            if (!response.ok) {
                let errorMessage = `Ошибка ${response.status}`;
                try {
                    const errBody = (await response.json()) as { error?: unknown };
                    if (typeof errBody.error === "string" && errBody.error.trim().length > 0) {
                        errorMessage = errBody.error;
                    }
                } catch {
                    // ignore non-JSON error body
                }
                throw new Error(errorMessage);
            }

            const data = (await response.json()) as QuotaSnapshot;

            if (!mountedRef.current || requestIdRef.current !== currentRequestId) {
                return;
            }

            setSnapshot(data);
        } catch (err) {
            if (!mountedRef.current || requestIdRef.current !== currentRequestId) {
                return;
            }

            const message = err instanceof Error ? err.message : "Не удалось загрузить квоту";
            setError(message);
        } finally {
            if (mountedRef.current && requestIdRef.current === currentRequestId) {
                setIsLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        void refreshQuota(false);

        return () => {
            mountedRef.current = false;
        };
    }, [refreshQuota]);

    useEffect(() => {
        if (prevGeneratingRef.current && !isGenerating) {
            void refreshQuota(true);
        }

        prevGeneratingRef.current = isGenerating;
    }, [isGenerating, refreshQuota]);

    return {
        snapshot,
        isLoading,
        error,
        refreshQuota,
    };
}
