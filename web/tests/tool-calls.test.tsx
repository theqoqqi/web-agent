import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { AgentSteps } from "../src/components/AgentSteps";
import { PermissionModal } from "../src/components/PermissionModal";
import { ToolCallItem } from "../src/components/ToolCallItem";
import { formatToolCallTitle, getToolCallCommand } from "../src/lib/tool-calls";

describe("formatToolCallTitle", () => {
    test("использует toolSummary для run_command и не понижает аббревиатуры", () => {
        expect(
            formatToolCallTitle({
                toolCallId: "tc-1",
                name: "run_command",
                kind: "execute",
                status: "in_progress",
                title: "ls -la /srv",
                rawInput: {
                    CommandLine: "ls -la /srv",
                    toolSummary: "Check server directory",
                },
            }),
        ).toBe("Running check server directory");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-2",
                name: "run_command",
                kind: "execute",
                status: "completed",
                title: "curl http://localhost/api",
                rawInput: {
                    CommandLine: "curl http://localhost/api",
                    toolSummary: "API health check",
                },
            }),
        ).toBe("Ran API health check");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-3",
                name: "run_command",
                kind: "execute",
                status: "completed",
                title: "ls -la /srv && curl -sS https://api.github.com",
                rawInput: {
                    CommandLine: "ls -la /srv && curl -sS https://api.github.com",
                    toolSummary: "Проверка /srv и GitHub API",
                },
            }),
        ).toBe("Проверка /srv и GitHub API");
    });

    test("различает read_file, edit_file, write_file и форматирует диапазоны строк", () => {
        expect(
            formatToolCallTitle({
                toolCallId: "tc-r",
                name: "read_file",
                kind: "read",
                status: "completed",
                title: "File ../srv/app/server.js",
                rawInput: {
                    Path: "/srv/app/server.js",
                    StartLine: 10,
                    EndLine: 85,
                },
            }),
        ).toBe("Read server.js:10-85");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-e",
                name: "edit_file",
                kind: "edit",
                status: "completed",
                title: "File ../srv/app/SaveManager.js",
                rawInput: {
                    Path: "/srv/app/SaveManager.js",
                },
            }),
        ).toBe("Edited SaveManager.js");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-w",
                name: "write_file",
                kind: "edit",
                status: "in_progress",
                title: "File ../srv/app/index.ts",
                rawInput: {
                    Path: "/srv/app/index.ts",
                },
            }),
        ).toBe("Writing index.ts");
    });

    test("форматирует search_web, update_steps, manage_task, ask_question и invoke_subagent", () => {
        expect(
            formatToolCallTitle({
                toolCallId: "tc-s1",
                name: "search_web",
                kind: "search",
                status: "completed",
                title: "\"vitest config\" on Web",
                rawInput: { query: "vitest config" },
            }),
        ).toBe("Searched web for \"vitest config\"");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-s2",
                name: "search_web",
                kind: "search",
                status: "completed",
                rawInput: { query: "список городов" },
            }),
        ).toBe("Поиск в сети: \"список городов\"");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-u",
                name: "update_steps",
                kind: "other",
                status: "completed",
                title: "Run update_steps",
                rawInput: {
                    steps: [
                        { status: "done", title: "Step 1" },
                        { status: "in_progress", title: "Verify API output" },
                    ],
                },
            }),
        ).toBe("Updated plan: Verify API output");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-m",
                name: "manage_task",
                kind: "other",
                status: "completed",
                title: "Run manage_task",
                rawInput: { Action: "status", TaskId: "task-1" },
            }),
        ).toBe("Checked background task");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-a",
                name: "ask_question",
                kind: "other",
                status: "in_progress",
                title: "Run ask_question",
                rawInput: {
                    questions: [{ question: "Which option do you prefer?" }],
                },
            }),
        ).toBe("Asking: Which option do you prefer?");

        expect(
            formatToolCallTitle({
                toolCallId: "tc-sub",
                name: "invoke_subagent",
                kind: "other",
                status: "in_progress",
                rawInput: { Role: "Codebase Researcher" },
            }),
        ).toBe("Running subagent: Codebase Researcher");
    });
});

describe("ToolCall UI integration", () => {
    test("ToolCallItem, AgentSteps и PermissionModal выводят отформатированный заголовок", () => {
        const runningTool = {
            toolCallId: "tc-live",
            name: "run_command",
            kind: "execute",
            status: "in_progress" as const,
            title: "cat /etc/nginx/nginx.conf",
            rawInput: {
                CommandLine: "cat /etc/nginx/nginx.conf",
                toolSummary: "Inspect nginx config",
            },
        };

        render(
            <>
                <AgentSteps
                    items={[{ kind: "tool_call", toolCall: runningTool }]}
                    isGenerating={true}
                    cwd="/srv"
                />
                <ToolCallItem
                    toolCall={{
                        ...runningTool,
                        toolCallId: "tc-done",
                        status: "completed",
                    }}
                    cwd="/srv"
                />
                <PermissionModal
                    item={{
                        id: "perm-1",
                        params: {
                            sessionId: "s-1",
                            toolCall: runningTool,
                            options: [{ optionId: "allow", name: "Allow" }],
                        },
                    }}
                    cwd="/srv"
                    onRespond={vi.fn()}
                />
            </>,
        );

        expect(screen.getAllByText("Running inspect nginx config")).toHaveLength(3);
        expect(screen.getByText("Ran inspect nginx config")).toBeInTheDocument();
    });

    test("при раскрытии run_command отображает выполненную команду вместе с выводом", () => {
        const commandTool = {
            toolCallId: "tc-cmd-1",
            name: "run_command",
            kind: "execute",
            status: "completed" as const,
            title: "ls -la /srv",
            rawInput: {
                CommandLine: "ls -la /srv",
                toolSummary: "List /srv contents",
            },
            content: [
                {
                    type: "content",
                    content: {
                        type: "text",
                        text: "total 16\ndrwxr-xr-x 2 root root 4096 Dec 1 11:00 app",
                    },
                },
            ],
        };

        expect(getToolCallCommand(commandTool)).toBe("ls -la /srv");
        expect(
            getToolCallCommand({
                toolCallId: "tc-read-1",
                name: "read_file",
                kind: "read",
                rawInput: { Path: "/srv/app.ts" },
            }),
        ).toBeNull();

        render(<ToolCallItem toolCall={commandTool} cwd="/srv" />);

        fireEvent.click(screen.getByRole("button"));

        expect(screen.getByText("$ ls -la /srv")).toBeInTheDocument();
        expect(screen.getByText(/drwxr-xr-x 2 root root/)).toBeInTheDocument();
    });
});
