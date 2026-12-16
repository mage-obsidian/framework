// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import type { InteractionHandlers } from "./islands.ts";

export interface InteractionTrigger {
    type: string;
    target: Element | null;
    field: FieldState | null;
    landmark?: Landmark | null;
    dispose?: () => void;
}

export interface Landmark {
    tag: string;
    index: number;
}

export interface FieldState {
    id: string;
    name: string;
    value: string;
    selectionStart: number | null;
    selectionEnd: number | null;
}

const PREFETCH_EVENTS = ["pointerenter", "touchstart", "focusin"] as const;
const ACTIVATE_EVENTS = ["click", "keydown", "input", "focusin"] as const;
const TRACK_EVENTS = ["input", "keyup", "click", "focusin", "select"] as const;
const TEXT_FIELD =
    "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable='true']";
const NATIVE_ACTION =
    "a[href], button[type=submit], input[type=submit], input[type=image], summary, label";

function captureField(root: Element, target: Element | null): FieldState | null {
    const active = root.ownerDocument.activeElement;
    const source = active && root.contains(active) ? active : target;
    if (!source || !source.matches?.(TEXT_FIELD)) {
        return null;
    }
    const field = source as HTMLInputElement;
    return {
        id: field.id,
        name: field.name ?? "",
        value: field.value ?? "",
        selectionStart: field.selectionStart ?? null,
        selectionEnd: field.selectionEnd ?? null,
    };
}

const REPLAYABLE_CONTROL = "summary, button:not([type=submit])";

function landmarkOf(root: Element, target: Element | null): Landmark | null {
    const control = target?.closest(REPLAYABLE_CONTROL);
    if (!control || !root.contains(control)) {
        return null;
    }
    const tag = control.tagName.toLowerCase();

    return { tag, index: Array.from(root.querySelectorAll(tag)).indexOf(control) };
}

function findField(root: Element, state: FieldState): HTMLInputElement | null {
    if (state.id) {
        const byId = root.ownerDocument.getElementById(state.id);
        if (byId && root.contains(byId)) {
            return byId as HTMLInputElement;
        }
    }
    if (state.name) {
        return root.querySelector<HTMLInputElement>(`[name="${CSS.escape(state.name)}"]`);
    }
    return null;
}

function restoreField(root: Element, state: FieldState): void {
    const field = findField(root, state);
    if (!field) {
        return;
    }
    if (field.value !== state.value) {
        field.value = state.value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (root.ownerDocument.activeElement !== field) {
        field.focus({ preventScroll: true });
    }
    if (state.selectionStart !== null && state.selectionEnd !== null) {
        try {
            field.setSelectionRange(state.selectionStart, state.selectionEnd);
        } catch {
            return;
        }
    }
}

function focusFirstControl(root: Element): void {
    const control = root.querySelector<HTMLElement>(
        "button:not([disabled]), a[href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
    );
    control?.focus({ preventScroll: true });
}

export function bindIslandInteraction(root: Element, handlers: InteractionHandlers): () => void {
    let released = false;
    const listeners: Array<[string, EventListener]> = [];

    const release = (): void => {
        released = true;
        for (const [type, listener] of listeners) {
            root.removeEventListener(type, listener, true);
        }
        listeners.length = 0;
    };

    const prefetchOnce = (() => {
        let done = false;
        return (): void => {
            if (!done) {
                done = true;
                handlers.prefetch();
            }
        };
    })();

    for (const type of PREFETCH_EVENTS) {
        const listener: EventListener = () => prefetchOnce();
        listeners.push([type, listener]);
        root.addEventListener(type, listener, { capture: true, passive: true });
    }

    for (const type of ACTIVATE_EVENTS) {
        const listener: EventListener = (event) => {
            if (released) {
                return;
            }
            const target = event.target instanceof Element ? event.target : null;
            if (type === "focusin" && !(target && target.matches(TEXT_FIELD))) {
                return;
            }
            release();
            handlers.prefetch();
            const trigger: InteractionTrigger = {
                type,
                target,
                field: captureField(root, target),
                landmark: landmarkOf(root, target),
            };
            const track = (): void => {
                trigger.field = captureField(root, null) ?? trigger.field;
            };
            for (const trackType of TRACK_EVENTS) {
                root.addEventListener(trackType, track, true);
            }
            trigger.dispose = () => {
                for (const trackType of TRACK_EVENTS) {
                    root.removeEventListener(trackType, track, true);
                }
            };
            handlers.activate(trigger);
        };
        listeners.push([type, listener]);
        root.addEventListener(type, listener, true);
    }

    return release;
}

export function settleInteraction(root: Element, trigger: InteractionTrigger | undefined): void {
    if (!trigger) {
        return;
    }
    trigger.dispose?.();
    if (trigger.field) {
        restoreField(root, trigger.field);
        return;
    }
    const target = trigger.target;
    if (trigger.type === "click" && target && target.isConnected && root.contains(target)) {
        if (!target.closest(NATIVE_ACTION)) {
            (target as HTMLElement).click();
        }
        return;
    }
    const landmark = trigger.landmark;
    if (trigger.type === "click" && landmark && !(target && root.contains(target))) {
        const equivalent = root.querySelectorAll<HTMLElement>(landmark.tag)[landmark.index];
        if (equivalent) {
            equivalent.click();
            return;
        }
    }
    if (!root.contains(root.ownerDocument.activeElement)) {
        focusFirstControl(root);
    }
}
