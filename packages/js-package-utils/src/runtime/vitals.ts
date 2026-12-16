// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
export type VitalsMetric = "LCP" | "INP" | "CLS";
export type VitalsRating = "good" | "needs-improvement" | "poor";
export type VitalsNavigation = "navigate" | "reload" | "back-forward-cache" | "prerender";

export interface VitalsDetail {
    eventType: string;
    inputDelay: number;
    processingTime: number;
    presentationDelay: number;
}

export interface VitalsReport {
    metric: VitalsMetric;
    value: number;
    rating: VitalsRating;
    navigation: VitalsNavigation;
    target?: string;
    detail?: VitalsDetail;
}

export interface NodeLike {
    nodeType?: number;
    tagName?: string;
    id?: string;
    className?: unknown;
}

export interface RectLike {
    width: number;
    height: number;
}

export interface LayoutShiftSourceLike {
    node?: NodeLike | null;
    previousRect?: RectLike;
    currentRect?: RectLike;
}

export interface LayoutShiftEntryLike {
    startTime: number;
    value: number;
    hadRecentInput: boolean;
    sources?: readonly LayoutShiftSourceLike[];
}

export interface LargestContentfulPaintEntryLike {
    startTime: number;
    element?: NodeLike | null;
}

export interface EventTimingEntryLike {
    name: string;
    startTime: number;
    duration: number;
    processingStart: number;
    processingEnd: number;
    interactionId?: number;
    target?: NodeLike | null;
}

export interface VitalsEnvironment {
    supports(entryType: "largest-contentful-paint" | "layout-shift" | "event"): boolean;
    observe(
        entryType: string,
        handler: (entries: readonly unknown[]) => void,
        options?: { durationThreshold?: number },
    ): () => void;
    now(): number;
    isPrerendering(): boolean;
    isHidden(): boolean;
    activationStart(): number;
    navigationType(): string;
    onHidden(handler: () => void): () => void;
    onActivated(handler: () => void): () => void;
    onRestored(handler: (timeStamp: number) => void): () => void;
    onFirstInput(handler: () => void): () => void;
    afterNextPaint(handler: () => void): void;
}

export interface Vitals {
    stop(): void;
}

const THRESHOLDS: Record<VitalsMetric, readonly [number, number]> = {
    LCP: [2500, 4000],
    INP: [200, 500],
    CLS: [0.1, 0.25],
};

const CLS_GAP_MS = 1000;
const CLS_WINDOW_MS = 5000;
const INP_TRACKED = 10;
const INP_PER_DROPPED = 50;
const INP_DURATION_THRESHOLD = 40;
const MAX_TARGET_LENGTH = 100;
const MAX_TARGET_CLASSES = 3;
const TOKEN = /^[A-Za-z0-9_-]+$/;

export function rateMetric(metric: VitalsMetric, value: number): VitalsRating {
    const [good, poor] = THRESHOLDS[metric];
    if (value <= good) {
        return "good";
    }
    return value <= poor ? "needs-improvement" : "poor";
}

export function describeTarget(node: NodeLike | null | undefined): string | undefined {
    if (
        !node ||
        node.nodeType !== 1 ||
        typeof node.tagName !== "string" ||
        !TOKEN.test(node.tagName)
    ) {
        return undefined;
    }
    let selector = node.tagName.toLowerCase();
    if (typeof node.id === "string" && TOKEN.test(node.id)) {
        selector += `#${node.id}`;
    }
    const classes = typeof node.className === "string" ? node.className.split(/\s+/) : [];
    for (const name of classes.filter((token) => TOKEN.test(token)).slice(0, MAX_TARGET_CLASSES)) {
        selector += `.${name}`;
    }
    return selector.slice(0, MAX_TARGET_LENGTH);
}

const area = (rect: RectLike | undefined): number => (rect ? rect.width * rect.height : 0);

function largestShiftSource(entry: LayoutShiftEntryLike): NodeLike | undefined {
    let best: NodeLike | undefined;
    let bestArea = -1;
    for (const source of entry.sources ?? []) {
        const size = Math.max(area(source.previousRect), area(source.currentRect));
        if (source.node && size > bestArea) {
            best = source.node;
            bestArea = size;
        }
    }
    return best;
}

export interface ClsResult {
    value: number;
    target?: string;
}

export function computeCls(entries: readonly LayoutShiftEntryLike[]): ClsResult {
    let windowEntries: LayoutShiftEntryLike[] = [];
    let windowValue = 0;
    let best: { value: number; entries: LayoutShiftEntryLike[] } = { value: 0, entries: [] };
    for (const entry of entries) {
        if (entry.hadRecentInput) {
            continue;
        }
        const first = windowEntries[0];
        const last = windowEntries[windowEntries.length - 1];
        const continues =
            first !== undefined &&
            last !== undefined &&
            entry.startTime - last.startTime < CLS_GAP_MS &&
            entry.startTime - first.startTime < CLS_WINDOW_MS;
        if (continues) {
            windowValue += entry.value;
            windowEntries.push(entry);
        } else {
            windowValue = entry.value;
            windowEntries = [entry];
        }
        if (windowValue > best.value) {
            best = { value: windowValue, entries: windowEntries };
        }
    }
    const largest = best.entries.reduce<LayoutShiftEntryLike | undefined>(
        (current, entry) =>
            current === undefined || entry.value > current.value ? entry : current,
        undefined,
    );
    const target = largest ? describeTarget(largestShiftSource(largest)) : undefined;
    return { value: best.value, ...(target !== undefined ? { target } : {}) };
}

export interface LcpOptions {
    activationStart?: number;
    frozenAt?: number;
}

export interface LcpResult {
    value: number;
    target?: string;
}

export function computeLcp(
    entries: readonly LargestContentfulPaintEntryLike[],
    options: LcpOptions = {},
): LcpResult | null {
    const limit = options.frozenAt ?? Number.POSITIVE_INFINITY;
    const eligible = entries.filter((entry) => entry.startTime < limit);
    const last = eligible[eligible.length - 1];
    if (!last) {
        return null;
    }
    const target = describeTarget(last.element);
    return {
        value: Math.max(last.startTime - (options.activationStart ?? 0), 0),
        ...(target !== undefined ? { target } : {}),
    };
}

export interface InpResult {
    value: number;
    target?: string;
    detail: VitalsDetail;
}

interface TrackedInteraction {
    id: number;
    latency: number;
    entry: EventTimingEntryLike;
}

export interface InteractionTracker {
    record(entry: EventTimingEntryLike): void;
    result(): InpResult | null;
}

export function createInteractionTracker(): InteractionTracker {
    const known = new Set<number>();
    const worst = new Map<number, TrackedInteraction>();

    const trim = (): void => {
        if (worst.size <= INP_TRACKED) {
            return;
        }
        let lowest: TrackedInteraction | undefined;
        for (const candidate of worst.values()) {
            if (lowest === undefined || candidate.latency < lowest.latency) {
                lowest = candidate;
            }
        }
        if (lowest) {
            worst.delete(lowest.id);
        }
    };

    return {
        record(entry) {
            const id = entry.interactionId ?? 0;
            if (id <= 0) {
                return;
            }
            known.add(id);
            const existing = worst.get(id);
            if (existing) {
                if (entry.duration > existing.latency) {
                    existing.latency = entry.duration;
                    existing.entry = entry;
                }
                return;
            }
            worst.set(id, { id, latency: entry.duration, entry });
            trim();
        },
        result() {
            if (worst.size === 0) {
                return null;
            }
            const ranked = Array.from(worst.values()).sort((a, b) => b.latency - a.latency);
            const index = Math.min(ranked.length - 1, Math.floor(known.size / INP_PER_DROPPED));
            const chosen = ranked[index];
            if (!chosen) {
                return null;
            }
            const { entry } = chosen;
            const target = describeTarget(entry.target);
            return {
                value: chosen.latency,
                ...(target !== undefined ? { target } : {}),
                detail: {
                    eventType: entry.name,
                    inputDelay: Math.max(entry.processingStart - entry.startTime, 0),
                    processingTime: Math.max(entry.processingEnd - entry.processingStart, 0),
                    presentationDelay: Math.max(
                        entry.startTime + entry.duration - entry.processingEnd,
                        0,
                    ),
                },
            };
        },
    };
}

interface Visit {
    navigation: VitalsNavigation;
    startedAt: number;
    activationStart: number;
    lcpEntries: LargestContentfulPaintEntryLike[];
    clsEntries: LayoutShiftEntryLike[];
    interactions: InteractionTracker;
    frozenAt: number | undefined;
    restoredPaint: number | undefined;
    lastSent: Partial<Record<VitalsMetric, number>>;
}

function navigationOf(
    environment: VitalsEnvironment,
    activationStart: number,
    prerendered: boolean,
): VitalsNavigation {
    if (prerendered || activationStart > 0 || environment.navigationType() === "prerender") {
        return "prerender";
    }
    return environment.navigationType() === "reload" ? "reload" : "navigate";
}

function newVisit(navigation: VitalsNavigation, startedAt: number, activationStart: number): Visit {
    return {
        navigation,
        startedAt,
        activationStart,
        lcpEntries: [],
        clsEntries: [],
        interactions: createInteractionTracker(),
        frozenAt: undefined,
        restoredPaint: undefined,
        lastSent: {},
    };
}

export function startVitals(
    onReport: (report: VitalsReport) => void,
    environment: VitalsEnvironment,
): Vitals {
    const releases: Array<() => void> = [];
    const supportsLcp = environment.supports("largest-contentful-paint");
    const supportsCls = environment.supports("layout-shift");
    const supportsInp = environment.supports("event");

    let prerendered = environment.isPrerendering();
    let visit = newVisit(
        navigationOf(environment, environment.activationStart(), prerendered),
        0,
        prerendered ? 0 : environment.activationStart(),
    );
    let hiddenFromStart = !prerendered && environment.isHidden();

    const freeze = (): void => {
        if (visit.frozenAt === undefined) {
            visit.frozenAt = environment.now();
        }
    };

    const emit = (metric: VitalsMetric, value: number, extra: Partial<VitalsReport> = {}): void => {
        if (visit.lastSent[metric] === value) {
            return;
        }
        visit.lastSent[metric] = value;
        onReport({
            metric,
            value,
            rating: rateMetric(metric, value),
            navigation: visit.navigation,
            ...extra,
        });
    };

    const flush = (): void => {
        if (environment.isPrerendering()) {
            return;
        }
        freeze();
        if (supportsLcp && !hiddenFromStart) {
            if (visit.restoredPaint !== undefined) {
                emit("LCP", visit.restoredPaint);
            } else {
                const lcp = computeLcp(visit.lcpEntries, {
                    activationStart: visit.activationStart,
                    frozenAt: visit.frozenAt,
                });
                if (lcp) {
                    emit("LCP", lcp.value, lcp.target !== undefined ? { target: lcp.target } : {});
                }
            }
        }
        if (supportsInp) {
            const inp = visit.interactions.result();
            if (inp) {
                emit("INP", inp.value, {
                    detail: inp.detail,
                    ...(inp.target !== undefined ? { target: inp.target } : {}),
                });
            }
        }
        if (supportsCls) {
            const cls = computeCls(visit.clsEntries);
            emit("CLS", cls.value, cls.target !== undefined ? { target: cls.target } : {});
        }
    };

    if (supportsLcp) {
        releases.push(
            environment.observe("largest-contentful-paint", (entries) => {
                if (visit.frozenAt !== undefined || visit.restoredPaint !== undefined) {
                    return;
                }
                for (const entry of entries as LargestContentfulPaintEntryLike[]) {
                    visit.lcpEntries.push(entry);
                }
            }),
        );
    }
    if (supportsCls) {
        releases.push(
            environment.observe("layout-shift", (entries) => {
                for (const entry of entries as LayoutShiftEntryLike[]) {
                    if (entry.startTime >= visit.startedAt) {
                        visit.clsEntries.push(entry);
                    }
                }
            }),
        );
    }
    if (supportsInp) {
        releases.push(
            environment.observe(
                "event",
                (entries) => {
                    for (const entry of entries as EventTimingEntryLike[]) {
                        if (entry.startTime >= visit.startedAt) {
                            visit.interactions.record(entry);
                        }
                    }
                },
                { durationThreshold: INP_DURATION_THRESHOLD },
            ),
        );
    }

    releases.push(environment.onFirstInput(freeze));
    releases.push(
        environment.onHidden(() => {
            flush();
        }),
    );
    releases.push(
        environment.onActivated(() => {
            if (!prerendered) {
                return;
            }
            prerendered = false;
            visit.activationStart = environment.activationStart();
            visit.navigation = "prerender";
            hiddenFromStart = environment.isHidden();
        }),
    );
    releases.push(
        environment.onRestored((timeStamp) => {
            const restored = newVisit("back-forward-cache", timeStamp, 0);
            hiddenFromStart = false;
            visit = restored;
            environment.afterNextPaint(() => {
                if (visit === restored) {
                    restored.restoredPaint = Math.max(environment.now() - timeStamp, 0);
                }
            });
        }),
    );

    return {
        stop() {
            for (const release of releases.splice(0)) {
                release();
            }
        },
    };
}

type PerformanceHost = Pick<Performance, "now" | "getEntriesByType">;

interface HostWindow {
    addEventListener(
        type: string,
        listener: (event: Event) => void,
        options?: AddEventListenerOptions | boolean,
    ): void;
    removeEventListener(
        type: string,
        listener: (event: Event) => void,
        options?: AddEventListenerOptions | boolean,
    ): void;
    requestAnimationFrame(callback: () => void): number;
    performance: PerformanceHost;
    PerformanceObserver?: typeof PerformanceObserver & { supportedEntryTypes?: readonly string[] };
    PerformanceEventTiming?: { prototype: object };
}

interface HostDocument {
    visibilityState: string;
    prerendering?: boolean;
    addEventListener(
        type: string,
        listener: (event: Event) => void,
        options?: AddEventListenerOptions | boolean,
    ): void;
    removeEventListener(
        type: string,
        listener: (event: Event) => void,
        options?: AddEventListenerOptions | boolean,
    ): void;
}

export function browserEnvironment(
    view: HostWindow = window as unknown as HostWindow,
    doc: HostDocument = document as unknown as HostDocument,
): VitalsEnvironment {
    const listen = (
        target: HostWindow | HostDocument,
        type: string,
        handler: (event: Event) => void,
        options?: AddEventListenerOptions | boolean,
    ): (() => void) => {
        target.addEventListener(type, handler, options);
        return () => target.removeEventListener(type, handler, options);
    };
    const navigationEntry = ():
        (PerformanceEntry & { type?: string; activationStart?: number }) | undefined =>
        view.performance.getEntriesByType("navigation")[0] as
            (PerformanceEntry & { type?: string; activationStart?: number }) | undefined;

    return {
        supports(entryType) {
            const supported = view.PerformanceObserver?.supportedEntryTypes ?? [];
            if (!supported.includes(entryType)) {
                return false;
            }
            return (
                entryType !== "event" ||
                (view.PerformanceEventTiming !== undefined &&
                    "interactionId" in view.PerformanceEventTiming.prototype)
            );
        },
        observe(entryType, handler, options = {}) {
            const Observer = view.PerformanceObserver;
            if (!Observer) {
                return () => {};
            }
            try {
                const observer = new Observer((list) => handler(list.getEntries()));
                observer.observe({
                    type: entryType,
                    buffered: true,
                    ...options,
                } as PerformanceObserverInit);
                return () => observer.disconnect();
            } catch {
                return () => {};
            }
        },
        now: () => view.performance.now(),
        isPrerendering: () => doc.prerendering === true,
        isHidden: () => doc.visibilityState === "hidden",
        activationStart: () => navigationEntry()?.activationStart ?? 0,
        navigationType: () => navigationEntry()?.type ?? "navigate",
        onHidden(handler) {
            const releaseVisibility = listen(doc, "visibilitychange", () => {
                if (doc.visibilityState === "hidden") {
                    handler();
                }
            });
            const releasePageHide = listen(view, "pagehide", handler);
            return () => {
                releaseVisibility();
                releasePageHide();
            };
        },
        onActivated: (handler) => listen(doc, "prerenderingchange", handler, { once: true }),
        onRestored: (handler) =>
            listen(view, "pageshow", (event) => {
                if ((event as PageTransitionEvent).persisted) {
                    handler(event.timeStamp);
                }
            }),
        onFirstInput(handler) {
            const releases = ["keydown", "click", "pointerdown"].map((type) =>
                listen(view, type, handler, { once: true, capture: true }),
            );
            return () => releases.forEach((release) => release());
        },
        afterNextPaint(handler) {
            view.requestAnimationFrame(() => view.requestAnimationFrame(handler));
        },
    };
}
