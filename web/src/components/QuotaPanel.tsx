import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import {
    formatQuotaPercent,
    formatResetCountdown,
    getQuotaPoolBuckets,
    hasQuotaPool,
    resolveDefaultQuotaPool,
    type QuotaBucket,
    type QuotaPoolKey,
    type QuotaSnapshot,
} from "../lib/quota";
import styles from "./QuotaPanel.module.css";

export interface QuotaPanelProps {
    snapshot: QuotaSnapshot | null;
    isLoading: boolean;
    error: string | null;
    activeModelId: string | null;
    onRefresh: () => void;
}

export function QuotaPanel({
    snapshot,
    isLoading,
    error,
    activeModelId,
    onRefresh,
}: QuotaPanelProps) {
    const defaultPool = resolveDefaultQuotaPool(activeModelId);
    const [manualPool, setManualPool] = useState<QuotaPoolKey | null>(null);
    const [nowMs, setNowMs] = useState(() => Date.now());

    useEffect(() => {
        setManualPool(null);
    }, [activeModelId]);

    useEffect(() => {
        if (!snapshot) {
            return;
        }

        const timer = setInterval(() => {
            setNowMs(Date.now());
        }, 30_000);

        return () => clearInterval(timer);
    }, [snapshot]);

    const hasGemini = hasQuotaPool(snapshot, "gemini");
    const has3p = hasQuotaPool(snapshot, "3p");
    const showPoolSwitcher = hasGemini && has3p;

    let selectedPool = manualPool ?? defaultPool;
    if (snapshot) {
        if (selectedPool === "3p" && !has3p && hasGemini) {
            selectedPool = "gemini";
        } else if (selectedPool === "gemini" && !hasGemini && has3p) {
            selectedPool = "3p";
        }
    }

    const poolBuckets = getQuotaPoolBuckets(snapshot, selectedPool);

    return (
        <section className={styles.panel} aria-label="Лимиты квот">
            <div className={styles.header}>
                <div className={styles.titleRow}>
                    <span className={styles.heading}>Квоты</span>
                    {showPoolSwitcher && (
                        <div className={styles.poolTabs} role="tablist" aria-label="Пул моделей">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={selectedPool === "gemini"}
                                className={[
                                    styles.poolTab,
                                    selectedPool === "gemini" ? styles.poolTabActive : "",
                                ]
                                    .filter(Boolean)
                                    .join(" ")}
                                onClick={() => setManualPool("gemini")}
                            >
                                Gemini
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={selectedPool === "3p"}
                                className={[
                                    styles.poolTab,
                                    selectedPool === "3p" ? styles.poolTabActive : "",
                                ]
                                    .filter(Boolean)
                                    .join(" ")}
                                onClick={() => setManualPool("3p")}
                            >
                                Claude·GPT
                            </button>
                        </div>
                    )}
                </div>

                <button
                    type="button"
                    className={styles.refreshBtn}
                    aria-label="Обновить квоты"
                    title="Обновить квоты"
                    disabled={isLoading}
                    onClick={onRefresh}
                >
                    <RefreshCw
                        size={13}
                        className={isLoading ? styles.spinIcon : undefined}
                    />
                </button>
            </div>

            {!snapshot && isLoading && (
                <div className={styles.statusText}>Загружаю лимиты...</div>
            )}

            {!snapshot && !isLoading && error && (
                <div className={styles.errorText} title={error}>
                    Не удалось загрузить лимиты
                </div>
            )}

            {snapshot && (
                <div className={styles.bars}>
                    {poolBuckets.fiveHour && (
                        <QuotaBarRow
                            label="5 часов"
                            bucket={poolBuckets.fiveHour}
                            nowMs={nowMs}
                        />
                    )}
                    {poolBuckets.weekly && (
                        <QuotaBarRow
                            label="Неделя"
                            bucket={poolBuckets.weekly}
                            nowMs={nowMs}
                        />
                    )}
                    {!poolBuckets.fiveHour && !poolBuckets.weekly && (
                        <div className={styles.statusText}>Нет данных по квотам</div>
                    )}
                    {error && (
                        <div className={styles.errorHint} title={error}>
                            Ошибка обновления
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}

interface QuotaBarRowProps {
    label: string;
    bucket: QuotaBucket;
    nowMs: number;
}

function QuotaBarRow({ label, bucket, nowMs }: QuotaBarRowProps) {
    const percent = formatQuotaPercent(bucket.remainingFraction);
    const countdown = formatResetCountdown(bucket, nowMs);
    const fillToneClass = getFillToneClass(percent);
    const resetDateTitle = formatResetDateTitle(bucket.resetTime);

    return (
        <div className={styles.row} title={resetDateTitle}>
            <div className={styles.rowMeta}>
                <span className={styles.rowLabel}>{label}</span>
                <span className={styles.rowStats}>
                    <strong className={styles.rowPercent}>{percent}%</strong>
                    <span className={styles.rowReset}>{countdown}</span>
                </span>
            </div>
            <div
                className={styles.track}
                role="progressbar"
                aria-label={`${label}: осталось ${percent}%`}
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
            >
                <div
                    className={[styles.fill, fillToneClass].join(" ")}
                    style={{ width: `${percent}%` }}
                />
            </div>
        </div>
    );
}

function getFillToneClass(percent: number): string {
    if (percent <= 10) {
        return styles.fillCritical ?? "";
    }
    if (percent <= 30) {
        return styles.fillWarn ?? "";
    }
    return styles.fillOk ?? "";
}

function formatResetDateTitle(resetTime: string): string | undefined {
    const parsed = Date.parse(resetTime);
    if (!Number.isFinite(parsed)) {
        return undefined;
    }

    try {
        return `Сброс: ${new Date(parsed).toLocaleString("ru-RU")}`;
    } catch {
        return undefined;
    }
}
