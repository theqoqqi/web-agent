import type { AcpToolCall, AcpToolCallStatus } from "../acp/types";

type JsonRecord = Record<string, unknown>;

const TASK_ACTION_LABELS: Record<
    string,
    { active: string; past: string; failed: string }
> = {
    list: {
        active: "Listing background tasks",
        past: "Listed background tasks",
        failed: "Failed to list background tasks",
    },
    status: {
        active: "Checking background task",
        past: "Checked background task",
        failed: "Failed to check background task",
    },
    kill: {
        active: "Stopping background task",
        past: "Stopped background task",
        failed: "Failed to stop background task",
    },
    send_input: {
        active: "Sending input to task",
        past: "Sent input to task",
        failed: "Failed to send input to task",
    },
};

export function formatToolCallTitle(toolCall: AcpToolCall): string {
    const status: AcpToolCallStatus = toolCall.status ?? "pending";
    const input = getToolInputRecord(toolCall);
    const name = toolCall.name?.trim() || "";

    if (isExecuteToolCall(toolCall)) {
        return formatRunCommandTitle(toolCall, input, status);
    }

    if (name === "read_file" || (!name && toolCall.kind === "read")) {
        const path = resolveToolFilePath(toolCall, input);
        if (path) {
            const target = formatFileTarget(
                path,
                readNumberField(input, "StartLine"),
                readNumberField(input, "EndLine"),
            );
            return `${selectStatusVerb(status, "Reading", "Read", "Failed to read")} ${target}`;
        }
    }

    if (name === "edit_file") {
        const path = resolveToolFilePath(toolCall, input);
        if (path) {
            return `${selectStatusVerb(status, "Editing", "Edited", "Failed to edit")} ${formatFileTarget(path)}`;
        }
    }

    if (name === "write_file" || (!name && toolCall.kind === "edit")) {
        const path = resolveToolFilePath(toolCall, input);
        if (path) {
            return `${selectStatusVerb(status, "Writing", "Wrote", "Failed to write")} ${formatFileTarget(path)}`;
        }
    }

    if (name === "search_web" || (!name && toolCall.kind === "search")) {
        const query =
            readStringField(input, "query") ?? extractSearchQueryFromTitle(toolCall.title);
        if (query) {
            if (hasCyrillic(query)) {
                return `Поиск в сети: "${query}"`;
            }
            return `${selectStatusVerb(status, "Searching web for", "Searched web for", "Web search failed:")} "${query}"`;
        }
    }

    if (name === "update_steps") {
        return formatUpdateStepsTitle(input, status);
    }

    if (name === "update_focus") {
        const focus = readStringField(input, "focus");
        if (focus) {
            return focus;
        }
    }

    if (name === "ask_question") {
        return formatAskQuestionTitle(input, status);
    }

    if (name === "manage_task") {
        const action = readStringField(input, "Action");
        const labels = action ? TASK_ACTION_LABELS[action] : undefined;
        if (labels) {
            return selectStatusVerb(status, labels.active, labels.past, labels.failed);
        }
        return selectStatusVerb(
            status,
            "Managing background task",
            "Managed background task",
            "Failed to manage background task",
        );
    }

    if (name === "invoke_subagent") {
        const role = readStringField(input, "Role");
        if (role) {
            if (hasCyrillic(role)) {
                return `Субагент: ${role}`;
            }
            return `${selectStatusVerb(status, "Running subagent", "Ran subagent", "Subagent failed")}: ${role}`;
        }
    }

    if (name === "call_mcp_tool") {
        const server = readStringField(input, "ServerName");
        const mcpTool = readStringField(input, "ToolName");
        if (mcpTool) {
            const target = server ? `${server}/${mcpTool}` : mcpTool;
            return `${selectStatusVerb(status, "Calling MCP tool", "Called MCP tool", "MCP tool failed")}: ${target}`;
        }
    }

    return toolCall.title?.trim() || name || toolCall.kind || toolCall.toolCallId;
}

export function getToolCallCommand(toolCall: AcpToolCall): string | null {
    if (!isExecuteToolCall(toolCall)) {
        return null;
    }

    const input = getToolInputRecord(toolCall);
    return readStringField(input, "CommandLine") || toolCall.title?.trim() || null;
}

function isExecuteToolCall(toolCall: AcpToolCall): boolean {
    const name = toolCall.name?.trim() || "";
    return name === "run_command" || (!name && toolCall.kind === "execute");
}

function formatRunCommandTitle(
    toolCall: AcpToolCall,
    input: JsonRecord | undefined,
    status: AcpToolCallStatus,
): string {
    const summary = readStringField(input, "toolSummary");
    if (summary) {
        if (hasCyrillic(summary)) {
            return summary;
        }
        const verb = selectStatusVerb(status, "Running", "Ran", "Failed:");
        return `${verb} ${lowerFirstIfNotAcronym(summary)}`;
    }

    const command = readStringField(input, "CommandLine") || toolCall.title?.trim() || "";
    if (!command) {
        return selectStatusVerb(
            status,
            "Running command",
            "Ran command",
            "Command failed",
        );
    }

    return compactCommandPreview(command);
}

function formatUpdateStepsTitle(
    input: JsonRecord | undefined,
    status: AcpToolCallStatus,
): string {
    const steps = Array.isArray(input?.steps) ? input.steps : [];
    const activeStep = steps.find(
        (step) => isRecord(step) && step.status === "in_progress" && typeof step.title === "string",
    ) as { title: string } | undefined;

    if (activeStep) {
        const stepTitle = activeStep.title.trim();
        if (hasCyrillic(stepTitle)) {
            return `План: ${stepTitle}`;
        }
        return `${selectStatusVerb(status, "Updating plan", "Updated plan", "Plan update failed")}: ${stepTitle}`;
    }

    if (steps.length > 0) {
        return `${selectStatusVerb(status, "Updating plan", "Updated plan", "Plan update failed")} (${steps.length})`;
    }

    return selectStatusVerb(status, "Updating plan", "Updated plan", "Plan update failed");
}

function formatAskQuestionTitle(
    input: JsonRecord | undefined,
    status: AcpToolCallStatus,
): string {
    const questions = Array.isArray(input?.questions) ? input.questions : [];
    const first = questions[0];

    if (isRecord(first) && typeof first.question === "string") {
        const text = first.question.trim();
        if (text) {
            const preview = truncateText(text, 80);
            if (hasCyrillic(preview)) {
                return preview;
            }
            return `${selectStatusVerb(status, "Asking", "Asked", "Question failed")}: ${preview}`;
        }
    }

    return selectStatusVerb(status, "Asking user", "Asked user", "Question failed");
}

function getToolInputRecord(toolCall: AcpToolCall): JsonRecord | undefined {
    if (isRecord(toolCall.rawInput)) {
        return toolCall.rawInput;
    }

    if (isRecord(toolCall.args)) {
        return toolCall.args;
    }

    return undefined;
}

function resolveToolFilePath(
    toolCall: AcpToolCall,
    input: JsonRecord | undefined,
): string | null {
    const direct = readStringField(input, "Path");
    if (direct) {
        return direct;
    }

    const locationPath = toolCall.locations?.[0]?.path?.trim();
    if (locationPath) {
        return locationPath;
    }

    return extractFilePathFromTitle(toolCall.title);
}

function extractFilePathFromTitle(title: string | undefined): string | null {
    const trimmed = title?.trim();
    if (!trimmed || !trimmed.startsWith("File ")) {
        return null;
    }

    const rest = trimmed.slice("File ".length).trim();
    return rest || null;
}

function extractSearchQueryFromTitle(title: string | undefined): string | null {
    const trimmed = title?.trim();
    if (!trimmed) {
        return null;
    }

    const match = trimmed.match(/^"(.+)"\s+on\s+Web$/i);
    return match?.[1]?.trim() || null;
}

function formatFileTarget(
    filePath: string,
    startLine?: number,
    endLine?: number,
): string {
    const cleanPath = filePath.replace(/^file:\/\//i, "");
    const parts = cleanPath.split(/[\\/]/).filter(Boolean);
    const fileName = parts[parts.length - 1] ?? cleanPath;

    if (startLine !== undefined && endLine !== undefined && endLine >= startLine) {
        return `${fileName}:${startLine}-${endLine}`;
    }

    if (startLine !== undefined) {
        return `${fileName}:${startLine}`;
    }

    return fileName;
}

function selectStatusVerb(
    status: AcpToolCallStatus,
    activeVerb: string,
    pastVerb: string,
    failedVerb: string,
): string {
    if (status === "failed") {
        return failedVerb;
    }

    if (status === "completed") {
        return pastVerb;
    }

    return activeVerb;
}

function lowerFirstIfNotAcronym(text: string): string {
    if (text.length < 2) {
        return text;
    }

    const first = text[0];
    const second = text[1];

    if (first && second && /[A-Z]/.test(first) && /[a-z]/.test(second)) {
        return `${first.toLowerCase()}${text.slice(1)}`;
    }

    return text;
}

function compactCommandPreview(command: string): string {
    const singleLine = command.replace(/\s+/g, " ").trim();
    return truncateText(singleLine, 90);
}

function truncateText(text: string, maxLength: number): string {
    if (text.length <= maxLength) {
        return text;
    }

    return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

function hasCyrillic(text: string): boolean {
    return /[а-яё]/i.test(text);
}

function readStringField(record: JsonRecord | undefined, key: string): string | null {
    const value = record?.[key];
    if (typeof value !== "string") {
        return null;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function readNumberField(record: JsonRecord | undefined, key: string): number | undefined {
    const value = record?.[key];
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
