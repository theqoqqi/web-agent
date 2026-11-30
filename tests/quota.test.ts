import { existsSync, mkdtempSync, realpathSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createAcpWsBridge } from "../src/bridge.js";
import type { BridgeConfig } from "../src/config.js";
import {
    createQuotaService,
    fetchQuotaFromAgy,
    parseStatusLineQuota,
    type QuotaSnapshot,
} from "../src/quota.js";

function createTestConfig(sandboxDir: string): BridgeConfig {
    return {
        host: "127.0.0.1",
        port: 0,
        wsPath: "/ws",
        command: process.execPath,
        args: [
            "-e",
            "process.stdin.resume();",
        ],
        defaultCwd: sandboxDir,
        shutdownGraceMs: 150,
        maxLineBytes: 1024 * 1024,
        heartbeatPingIntervalMs: 0,
        maxFileBytes: 1024 * 1024,
        viewerSnippetBytes: 100 * 1024,
        detachedTimeoutMs: 15 * 60 * 1000,
        maxReplayBufferLines: 2000,
    };
}

function createSampleSnapshot(fetchedAt: number): QuotaSnapshot {
    return {
        fetchedAt,
        email: "user@example.com",
        model: "Gemini 4 Hydrogen (High)",
        buckets: {
            "gemini-5h": {
                remainingFraction: 0.72,
                resetTime: "2026-11-30T15:00:00Z",
                resetInSeconds: 10800,
            },
            "gemini-weekly": {
                remainingFraction: 0.91,
                resetTime: "2026-12-07T08:00:00Z",
                resetInSeconds: 590000,
            },
            "3p-5h": {
                remainingFraction: 1,
                resetTime: "2026-11-30T16:00:00Z",
                resetInSeconds: 18000,
            },
            "3p-weekly": {
                remainingFraction: 0.85,
                resetTime: "2026-12-07T10:00:00Z",
                resetInSeconds: 604000,
            },
        },
    };
}

describe("quota module", () => {
    const tempDirs: string[] = [];
    const cleanups: Array<() => Promise<void>> = [];

    function createSandboxDir(): string {
        const dir = realpathSync(mkdtempSync(join(tmpdir(), "acp-quota-test-")));
        tempDirs.push(dir);
        return dir;
    }

    afterEach(async () => {
        while (cleanups.length > 0) {
            const cleanup = cleanups.pop();
            if (cleanup) {
                await cleanup();
            }
        }
        while (tempDirs.length > 0) {
            const dir = tempDirs.pop();
            if (dir) {
                await rm(dir, {
                    recursive: true,
                    force: true,
                });
            }
        }
    });

    test("parseStatusLineQuota takes the latest line containing non-empty quota buckets", () => {
        const ndjson = [
            JSON.stringify({
                agent_state: "authenticating",
                model: null,
            }),
            "not-json-line",
            JSON.stringify({
                agent_state: "idle",
                email: "test@example.com",
                model: {
                    display_name: "Gemini 4 Hydrogen (High)",
                },
                quota: {
                    "gemini-5h": {
                        remaining_fraction: 0.6929,
                        reset_time: "2026-11-30T13:30:03Z",
                        reset_in_seconds: 11146,
                    },
                    "gemini-weekly": {
                        remaining_fraction: 0.9159,
                        reset_time: "2026-12-07T08:30:03Z",
                        reset_in_seconds: 597946,
                    },
                },
            }),
        ].join("\n");

        const parsed = parseStatusLineQuota(ndjson, 1700000000000);
        expect(parsed).toEqual({
            fetchedAt: 1700000000000,
            email: "test@example.com",
            model: "Gemini 4 Hydrogen (High)",
            buckets: {
                "gemini-5h": {
                    remainingFraction: 0.6929,
                    resetTime: "2026-11-30T13:30:03Z",
                    resetInSeconds: 11146,
                },
                "gemini-weekly": {
                    remainingFraction: 0.9159,
                    resetTime: "2026-12-07T08:30:03Z",
                    resetInSeconds: 597946,
                },
            },
        });
    });

    test("parseStatusLineQuota returns null when quota object is missing or empty", () => {
        expect(parseStatusLineQuota("", 1000)).toBeNull();
        expect(
            parseStatusLineQuota(
                JSON.stringify({
                    agent_state: "idle",
                    quota: {},
                }),
                1000,
            ),
        ).toBeNull();
    });

    test("createQuotaService caches within TTL, deduplicates concurrent calls, and supports forceRefresh", async () => {
        let currentTime = 1_000;
        let fetchCount = 0;
        const service = createQuotaService({
            cacheTtlMs: 60_000,
            now: () => currentTime,
            fetcher: async () => {
                fetchCount += 1;
                await new Promise((resolve) => setTimeout(resolve, 15));
                return createSampleSnapshot(currentTime);
            },
        });

        const [first, second] = await Promise.all([
            service.getQuota(),
            service.getQuota(),
        ]);
        expect(fetchCount).toBe(1);
        expect(first).toEqual(second);

        currentTime += 30_000;
        await service.getQuota();
        expect(fetchCount).toBe(1);

        await service.getQuota(true);
        expect(fetchCount).toBe(2);

        currentTime += 65_000;
        await service.getQuota();
        expect(fetchCount).toBe(3);
    });

    test("fetchQuotaFromAgy reads statusLine output file and deletes temporary file afterwards", async () => {
        let observedOutFile = "";
        const snapshot = await fetchQuotaFromAgy({
            command: "agy",
            cwd: "/srv",
            env: {},
            now: () => 5000,
            runPtyProbe: async (_cmd, settingsJson, outFile) => {
                observedOutFile = outFile;
                const parsedSettings = JSON.parse(settingsJson) as {
                    statusLine?: { command?: string };
                };
                expect(parsedSettings.statusLine?.command).toContain(outFile);
                await writeFile(
                    outFile,
                    `${JSON.stringify({
                        quota: {
                            "gemini-5h": {
                                remaining_fraction: 0.5,
                                reset_time: "2026-11-30T15:00:00Z",
                                reset_in_seconds: 3600,
                            },
                        },
                    })}\n`,
                    "utf8",
                );
            },
        });

        expect(snapshot.fetchedAt).toBe(5000);
        expect(snapshot.buckets["gemini-5h"]?.remainingFraction).toBe(0.5);
        expect(existsSync(observedOutFile)).toBe(false);
    });

    test("exposes /api/quota HTTP endpoint on bridge server", async () => {
        const sandboxDir = createSandboxDir();
        const sample = createSampleSnapshot(1700000000000);
        const getQuota = vi.fn(async (force?: boolean) => ({
            ...sample,
            fetchedAt: force ? 1700000005000 : sample.fetchedAt,
        }));

        const bridge = await createAcpWsBridge(createTestConfig(sandboxDir), {
            quotaService: {
                getQuota,
            },
        });
        cleanups.push(() => bridge.close());

        const baseUrl = `http://127.0.0.1:${bridge.port}`;
        const res = await fetch(`${baseUrl}/api/quota`);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("application/json");
        expect(await res.json()).toEqual(sample);
        expect(getQuota).toHaveBeenCalledWith(false);

        const refreshRes = await fetch(`${baseUrl}/api/quota?refresh=1`);
        expect(refreshRes.status).toBe(200);
        const refreshedBody = (await refreshRes.json()) as QuotaSnapshot;
        expect(refreshedBody.fetchedAt).toBe(1700000005000);
        expect(getQuota).toHaveBeenCalledWith(true);

        const postRes = await fetch(`${baseUrl}/api/quota`, {
            method: "POST",
        });
        expect(postRes.status).toBe(405);
        expect(postRes.headers.get("allow")).toBe("GET, HEAD");
    });

    test("returns 502 JSON error when /api/quota fetch fails", async () => {
        const sandboxDir = createSandboxDir();
        const bridge = await createAcpWsBridge(createTestConfig(sandboxDir), {
            logger: {
                info: () => {},
                error: () => {},
            },
            quotaService: {
                getQuota: async () => {
                    throw new Error("OAuth token expired");
                },
            },
        });
        cleanups.push(() => bridge.close());

        const res = await fetch(`http://127.0.0.1:${bridge.port}/api/quota`);
        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({
            error: "OAuth token expired",
        });
    });
});
