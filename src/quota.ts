import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEFAULT_CACHE_TTL_MS = 60_000;
const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
const QUOTA_ROUTE_PATH = "/api/quota";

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

export interface QuotaLogger {
    error: (message: string) => void;
}

export interface CreateQuotaServiceOptions {
    cacheTtlMs?: number;
    now?: () => number;
    fetcher: () => Promise<QuotaSnapshot>;
}

export interface QuotaService {
    getQuota: (forceRefresh?: boolean) => Promise<QuotaSnapshot>;
}

export interface FetchQuotaFromAgyOptions {
    command: string;
    cwd: string;
    env: NodeJS.ProcessEnv;
    timeoutMs?: number;
    now?: () => number;
    runPtyProbe?: (
        command: string,
        settingsJson: string,
        outFile: string,
        cwd: string,
        env: NodeJS.ProcessEnv,
        timeoutMs: number,
    ) => Promise<void>;
}

export function createQuotaService(options: CreateQuotaServiceOptions): QuotaService {
    const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    const now = options.now ?? (() => Date.now());
    let cached: QuotaSnapshot | null = null;
    let inFlight: Promise<QuotaSnapshot> | null = null;

    return {
        getQuota: async (forceRefresh = false): Promise<QuotaSnapshot> => {
            if (!forceRefresh && cached !== null && now() - cached.fetchedAt < cacheTtlMs) {
                return cached;
            }

            if (inFlight !== null) {
                return inFlight;
            }

            inFlight = options
                .fetcher()
                .then((snapshot) => {
                    cached = snapshot;
                    return snapshot;
                })
                .finally(() => {
                    inFlight = null;
                });

            return inFlight;
        },
    };
}

export async function fetchQuotaFromAgy(
    options: FetchQuotaFromAgyOptions,
): Promise<QuotaSnapshot> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
    const now = options.now ?? (() => Date.now());
    const outFile = join(tmpdir(), `acp-quota-${randomUUID()}.jsonl`);
    const quotedOut = quoteShellArg(outFile);
    const settingsJson = JSON.stringify({
        statusLine: {
            type: "command",
            command: `cat >> ${quotedOut} && printf '\\n' >> ${quotedOut}`,
        },
    });
    const runProbe = options.runPtyProbe ?? runPythonPtyProbe;

    try {
        await runProbe(
            options.command,
            settingsJson,
            outFile,
            options.cwd,
            options.env,
            timeoutMs,
        );

        let rawContent = "";
        try {
            rawContent = await readFile(outFile, "utf8");
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`Failed to read statusLine quota output: ${message}`);
        }

        const snapshot = parseStatusLineQuota(rawContent, now());
        if (!snapshot) {
            throw new Error("Quota payload was not reported by agent statusLine");
        }

        return snapshot;
    } finally {
        await rm(outFile, {
            force: true,
        }).catch(() => {});
    }
}

export function parseStatusLineQuota(
    rawNdjson: string,
    fetchedAt: number,
): QuotaSnapshot | null {
    const lines = rawNdjson.split(/\r?\n/);

    for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index]?.trim();
        if (!line) {
            continue;
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(line);
        } catch {
            continue;
        }

        if (typeof parsed !== "object" || parsed === null) {
            continue;
        }

        const record = parsed as Record<string, unknown>;
        const buckets = parseQuotaBuckets(record.quota);
        if (!buckets) {
            continue;
        }

        const snapshot: QuotaSnapshot = {
            fetchedAt,
            buckets,
        };

        if (typeof record.email === "string" && record.email.trim().length > 0) {
            snapshot.email = record.email.trim();
        }

        const modelName = extractModelName(record.model);
        if (modelName) {
            snapshot.model = modelName;
        }

        return snapshot;
    }

    return null;
}

export async function handleQuotaRequest(
    req: IncomingMessage,
    res: ServerResponse,
    quotaService: QuotaService,
    logger: QuotaLogger,
): Promise<boolean> {
    const parsedUrl = parseRequestUrl(req.url);
    if (parsedUrl.pathname !== QUOTA_ROUTE_PATH && parsedUrl.pathname !== `${QUOTA_ROUTE_PATH}/`) {
        return false;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(
            res,
            405,
            {
                error: "Method not allowed",
            },
            req.method === "HEAD",
            {
                Allow: "GET, HEAD",
            },
        );
        return true;
    }

    const refreshParam = parsedUrl.searchParams.get("refresh");
    const forceRefresh = refreshParam === "1" || refreshParam === "true";
    const isHead = req.method === "HEAD";

    try {
        const snapshot = await quotaService.getQuota(forceRefresh);
        sendJson(res, 200, snapshot, isHead);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error(`[acp-bridge] Quota fetch error: ${message}`);
        sendJson(
            res,
            502,
            {
                error: message,
            },
            isHead,
        );
    }

    return true;
}

function parseQuotaBuckets(rawQuota: unknown): Record<string, QuotaBucket> | null {
    if (typeof rawQuota !== "object" || rawQuota === null || Array.isArray(rawQuota)) {
        return null;
    }

    const buckets: Record<string, QuotaBucket> = {};
    for (const [key, value] of Object.entries(rawQuota as Record<string, unknown>)) {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            continue;
        }

        const entry = value as Record<string, unknown>;
        if (
            typeof entry.remaining_fraction !== "number" ||
            !Number.isFinite(entry.remaining_fraction) ||
            typeof entry.reset_time !== "string" ||
            typeof entry.reset_in_seconds !== "number" ||
            !Number.isFinite(entry.reset_in_seconds)
        ) {
            continue;
        }

        buckets[key] = {
            remainingFraction: entry.remaining_fraction,
            resetTime: entry.reset_time,
            resetInSeconds: entry.reset_in_seconds,
        };
    }

    return Object.keys(buckets).length > 0 ? buckets : null;
}

function extractModelName(rawModel: unknown): string | undefined {
    if (typeof rawModel === "string" && rawModel.trim().length > 0) {
        return rawModel.trim();
    }

    if (typeof rawModel === "object" && rawModel !== null) {
        const record = rawModel as Record<string, unknown>;
        if (typeof record.display_name === "string" && record.display_name.trim().length > 0) {
            return record.display_name.trim();
        }
        if (typeof record.id === "string" && record.id.trim().length > 0) {
            return record.id.trim();
        }
    }

    return undefined;
}

function runPythonPtyProbe(
    command: string,
    settingsJson: string,
    outFile: string,
    cwd: string,
    env: NodeJS.ProcessEnv,
    timeoutMs: number,
): Promise<void> {
    if (process.platform === "win32") {
        return Promise.reject(new Error("Quota statusLine PTY probe is only supported on POSIX systems"));
    }

    const pythonScript = `
import json, os, pty, select, signal, sys, time

cmd = sys.argv[1]
settings_json = sys.argv[2]
out_file = sys.argv[3]
timeout_sec = float(sys.argv[4])

def has_quota(path):
    if not os.path.exists(path):
        return False
    try:
        with open(path, 'r', encoding='utf-8') as f:
            for raw in f:
                s = raw.strip()
                if not s:
                    continue
                obj = json.loads(s)
                q = obj.get('quota')
                if isinstance(q, dict) and len(q) > 0:
                    return True
    except Exception:
        return False
    return False

pid, fd = pty.fork()
if pid == 0:
    os.execvp(cmd, [cmd, '--settings', settings_json])

deadline = time.monotonic() + timeout_sec
found = False
try:
    while time.monotonic() < deadline:
        r, _, _ = select.select([fd], [], [], 0.15)
        if r:
            try:
                data = os.read(fd, 8192)
                if not data:
                    break
            except OSError:
                break
        if has_quota(out_file):
            found = True
            break
finally:
    try:
        os.write(fd, b'\\x04\\x04')
    except OSError:
        pass
    try:
        os.close(fd)
    except OSError:
        pass
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        pass
    for _ in range(10):
        try:
            waited_pid, _ = os.waitpid(pid, os.WNOHANG)
            if waited_pid == pid:
                break
        except ChildProcessError:
            break
        time.sleep(0.05)
    else:
        try:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
        except (OSError, ChildProcessError):
            pass

sys.exit(0 if found else 1)
`;

    return new Promise((resolve, reject) => {
        const timeoutSeconds = (timeoutMs / 1000).toFixed(2);
        const child = spawn(
            "python3",
            [
                "-c",
                pythonScript,
                command,
                settingsJson,
                outFile,
                timeoutSeconds,
            ],
            {
                cwd,
                env: {
                    ...env,
                    TERM: env.TERM || "xterm-256color",
                },
                stdio: [
                    "ignore",
                    "pipe",
                    "pipe",
                ],
            },
        );

        let stderr = "";
        child.stderr?.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
        });

        const hardTimer = setTimeout(() => {
            if (!child.killed && child.exitCode === null) {
                child.kill("SIGKILL");
            }
        }, timeoutMs + 2000);

        child.on("error", (error) => {
            clearTimeout(hardTimer);
            reject(new Error(`Failed to run python3 quota probe: ${error.message}`));
        });

        child.on("exit", (code, signal) => {
            clearTimeout(hardTimer);
            if (code === 0) {
                resolve();
                return;
            }
            const detail = stderr.trim();
            reject(
                new Error(
                    `Quota probe exited with ${signal ? `signal ${signal}` : `code ${code ?? "null"}`}${detail ? `: ${detail}` : ""}`,
                ),
            );
        });
    });
}

function quoteShellArg(value: string): string {
    return `'${value.replaceAll("'", "'\\''")}'`;
}

function parseRequestUrl(rawUrl: string | undefined): URL {
    try {
        return new URL(rawUrl ?? "/", "http://127.0.0.1");
    } catch {
        return new URL("/", "http://127.0.0.1");
    }
}

function sendJson(
    res: ServerResponse,
    statusCode: number,
    payload: unknown,
    isHead: boolean,
    extraHeaders: Record<string, string> = {},
): void {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        ...extraHeaders,
    });
    res.end(isHead ? undefined : body);
}
