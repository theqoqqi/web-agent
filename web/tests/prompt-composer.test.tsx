import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { PromptComposer } from "../src/components/PromptComposer";

const originalMatchMedia = window.matchMedia;
const originalUserAgentDescriptor = Object.getOwnPropertyDescriptor(
    Navigator.prototype,
    "userAgent",
);

function mockDeviceEnvironment(options: {
    coarsePointer: boolean;
    userAgent: string;
}) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query === "(pointer: coarse)" ? options.coarsePointer : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
    }));

    Object.defineProperty(Navigator.prototype, "userAgent", {
        configurable: true,
        get: () => options.userAgent,
    });
}

afterEach(() => {
    window.matchMedia = originalMatchMedia;

    if (originalUserAgentDescriptor) {
        Object.defineProperty(
            Navigator.prototype,
            "userAgent",
            originalUserAgentDescriptor,
        );
    }
});

describe("PromptComposer", () => {
    test("на десктопе Enter отправляет сообщение, а Shift+Enter оставляет перевод строки", () => {
        mockDeviceEnvironment({
            coarsePointer: false,
            userAgent:
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
        });

        const onSend = vi.fn();

        render(
            <PromptComposer
                isGenerating={false}
                canSend={true}
                availableCommands={[]}
                onSend={onSend}
                onCancel={vi.fn()}
            />,
        );

        const textarea = screen.getByLabelText("Текст сообщения");
        expect(textarea).toHaveAttribute("enterkeyhint", "send");

        fireEvent.change(textarea, { target: { value: "Первая строка" } });

        const shiftEnterNotPrevented = fireEvent.keyDown(textarea, {
            key: "Enter",
            shiftKey: true,
        });
        expect(shiftEnterNotPrevented).toBe(true);
        expect(onSend).not.toHaveBeenCalled();

        const enterNotPrevented = fireEvent.keyDown(textarea, {
            key: "Enter",
            shiftKey: false,
        });
        expect(enterNotPrevented).toBe(false);
        expect(onSend).toHaveBeenCalledWith("Первая строка");
        expect(textarea).toHaveValue("");
    });

    test("на устройстве с pointer: coarse Enter делает перевод строки и не отправляет сообщение", () => {
        mockDeviceEnvironment({
            coarsePointer: true,
            userAgent:
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
        });

        const onSend = vi.fn();

        render(
            <PromptComposer
                isGenerating={false}
                canSend={true}
                availableCommands={[]}
                onSend={onSend}
                onCancel={vi.fn()}
            />,
        );

        const textarea = screen.getByLabelText("Текст сообщения");
        expect(textarea).toHaveAttribute("enterkeyhint", "enter");

        fireEvent.change(textarea, { target: { value: "Текст с телефона" } });

        const enterNotPrevented = fireEvent.keyDown(textarea, {
            key: "Enter",
            shiftKey: false,
        });
        expect(enterNotPrevented).toBe(true);
        expect(onSend).not.toHaveBeenCalled();
        expect(textarea).toHaveValue("Текст с телефона");

        fireEvent.click(screen.getByRole("button", { name: "Отправить сообщение" }));
        expect(onSend).toHaveBeenCalledWith("Текст с телефона");
    });

    test("при мобильном userAgent Enter также не отправляет сообщение", () => {
        mockDeviceEnvironment({
            coarsePointer: false,
            userAgent:
                "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36",
        });

        const onSend = vi.fn();

        render(
            <PromptComposer
                isGenerating={false}
                canSend={true}
                availableCommands={[]}
                onSend={onSend}
                onCancel={vi.fn()}
            />,
        );

        const textarea = screen.getByLabelText("Текст сообщения");
        expect(textarea).toHaveAttribute("enterkeyhint", "enter");

        fireEvent.change(textarea, { target: { value: "Android строка" } });

        const enterNotPrevented = fireEvent.keyDown(textarea, {
            key: "Enter",
            shiftKey: false,
        });
        expect(enterNotPrevented).toBe(true);
        expect(onSend).not.toHaveBeenCalled();
    });

    test("во время генерации поле ввода доступно для набора текста, но отправка заблокирована", () => {
        mockDeviceEnvironment({
            coarsePointer: false,
            userAgent:
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
        });

        const onSend = vi.fn();
        const onCancel = vi.fn();

        const { rerender } = render(
            <PromptComposer
                isGenerating={true}
                canSend={true}
                availableCommands={[]}
                onSend={onSend}
                onCancel={onCancel}
            />,
        );

        const textarea = screen.getByLabelText("Текст сообщения");
        expect(textarea).not.toBeDisabled();

        fireEvent.change(textarea, { target: { value: "Черновик следующего запроса" } });
        expect(textarea).toHaveValue("Черновик следующего запроса");

        fireEvent.keyDown(textarea, {
            key: "Enter",
            shiftKey: false,
        });
        expect(onSend).not.toHaveBeenCalled();
        expect(textarea).toHaveValue("Черновик следующего запроса");

        expect(
            screen.getByRole("button", { name: "Остановить генерацию" }),
        ).toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: "Отправить сообщение" }),
        ).not.toBeInTheDocument();

        rerender(
            <PromptComposer
                isGenerating={false}
                canSend={true}
                availableCommands={[]}
                onSend={onSend}
                onCancel={onCancel}
            />,
        );

        fireEvent.click(screen.getByRole("button", { name: "Отправить сообщение" }));
        expect(onSend).toHaveBeenCalledWith("Черновик следующего запроса");
    });
});
