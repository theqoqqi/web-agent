import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { QuotaPanel } from "../src/components/QuotaPanel";
import {
    formatQuotaPercent,
    formatResetCountdown,
    getQuotaPoolBuckets,
    resolveDefaultQuotaPool,
    type QuotaSnapshot,
} from "../src/lib/quota";

function createSnapshot(): QuotaSnapshot {
    return {
        fetchedAt: Date.parse("2026-11-30T10:00:00Z"),
        email: "user@example.com",
        buckets: {
            "gemini-5h": {
                remainingFraction: 0.6929,
                resetTime: "2026-11-30T13:05:00Z",
                resetInSeconds: 11100,
            },
            "gemini-weekly": {
                remainingFraction: 0.9159,
                resetTime: "2026-12-07T08:00:00Z",
                resetInSeconds: 597600,
            },
            "3p-5h": {
                remainingFraction: 0.25,
                resetTime: "2026-11-30T14:30:00Z",
                resetInSeconds: 16200,
            },
            "3p-weekly": {
                remainingFraction: 0.08,
                resetTime: "2026-12-07T10:00:00Z",
                resetInSeconds: 604800,
            },
        },
    };
}

describe("quota helpers", () => {
    test("определяет пул квот по activeModelId и форматирует проценты с обратным отсчётом", () => {
        expect(resolveDefaultQuotaPool("gemini-4-hydrogen-high")).toBe("gemini");
        expect(resolveDefaultQuotaPool("claude-sonnet-4-6")).toBe("3p");
        expect(resolveDefaultQuotaPool("gpt-oss-120b-medium")).toBe("3p");
        expect(resolveDefaultQuotaPool(null)).toBe("gemini");

        expect(formatQuotaPercent(0.6929)).toBe(69);
        expect(formatQuotaPercent(1.2)).toBe(100);
        expect(formatQuotaPercent(-0.1)).toBe(0);

        const nowMs = Date.parse("2026-11-30T10:00:00Z");
        const snapshot = createSnapshot();
        const gemini = getQuotaPoolBuckets(snapshot, "gemini");
        expect(gemini.fiveHour).not.toBeNull();
        expect(gemini.weekly).not.toBeNull();
        expect(formatResetCountdown(gemini.fiveHour!, nowMs)).toBe("через 3ч 5м");
        expect(formatResetCountdown(gemini.weekly!, nowMs)).toBe("через 6д 22ч");
    });
});

describe("QuotaPanel", () => {
    test("показывает 5-часовую и недельную квоты, переключает пул и вызывает onRefresh", () => {
        const snapshot = createSnapshot();
        const onRefresh = vi.fn();

        const { rerender } = render(
            <QuotaPanel
                snapshot={snapshot}
                isLoading={false}
                error={null}
                activeModelId="gemini-4-hydrogen-high"
                onRefresh={onRefresh}
            />,
        );

        expect(screen.getByText("5 часов")).toBeInTheDocument();
        expect(screen.getByText("69%")).toBeInTheDocument();
        expect(screen.getByText("Неделя")).toBeInTheDocument();
        expect(screen.getByText("92%")).toBeInTheDocument();

        const claudeTab = screen.getByRole("tab", { name: "Claude·GPT" });
        fireEvent.click(claudeTab);
        expect(screen.getByText("25%")).toBeInTheDocument();
        expect(screen.getByText("8%")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Обновить квоты" }));
        expect(onRefresh).toHaveBeenCalledTimes(1);

        rerender(
            <QuotaPanel
                snapshot={snapshot}
                isLoading={false}
                error={null}
                activeModelId="claude-sonnet-4-6"
                onRefresh={onRefresh}
            />,
        );
        expect(screen.getByRole("tab", { name: "Claude·GPT" })).toHaveAttribute(
            "aria-selected",
            "true",
        );
        expect(screen.getByText("25%")).toBeInTheDocument();
    });

    test("отображает состояния загрузки и ошибки при отсутствии снимка", () => {
        const { rerender } = render(
            <QuotaPanel
                snapshot={null}
                isLoading={true}
                error={null}
                activeModelId={null}
                onRefresh={vi.fn()}
            />,
        );
        expect(screen.getByText("Загружаю лимиты...")).toBeInTheDocument();

        rerender(
            <QuotaPanel
                snapshot={null}
                isLoading={false}
                error="OAuth error"
                activeModelId={null}
                onRefresh={vi.fn()}
            />,
        );
        expect(screen.getByText("Не удалось загрузить лимиты")).toBeInTheDocument();
    });
});
