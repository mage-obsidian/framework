// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
    computeCls,
    computeLcp,
    createInteractionTracker,
    describeTarget,
    rateMetric,
    startVitals,
    type EventTimingEntryLike,
    type LayoutShiftEntryLike,
    type NodeLike,
    type VitalsEnvironment,
    type VitalsReport,
} from "../../runtime/vitals.ts";

const element = (tagName: string, id = "", className = ""): NodeLike => ({
    nodeType: 1,
    tagName,
    id,
    className,
});

const shift = (startTime: number, value: number, hadRecentInput = false): LayoutShiftEntryLike => ({
    startTime,
    value,
    hadRecentInput,
});

const interaction = (id: number, duration: number, name = "click"): EventTimingEntryLike => ({
    name,
    startTime: 1000,
    duration,
    processingStart: 1010,
    processingEnd: 1060,
    interactionId: id,
    target: element("button", "buy", "btn btn-primary"),
});

interface FakeOptions {
    supported?: string[];
    prerendering?: boolean;
    hidden?: boolean;
    activationStart?: number;
    navigationType?: string;
}

function fakeEnvironment(options: FakeOptions = {}) {
    const supported = new Set(
        options.supported ?? ["largest-contentful-paint", "layout-shift", "event"],
    );
    const observers = new Map<string, (entries: readonly unknown[]) => void>();
    const hiddenHandlers = new Set<() => void>();
    const activatedHandlers = new Set<() => void>();
    const restoredHandlers = new Set<(timeStamp: number) => void>();
    const inputHandlers = new Set<() => void>();
    const paints: Array<() => void> = [];
    const state = {
        now: 60_000,
        prerendering: options.prerendering ?? false,
        hidden: options.hidden ?? false,
        activationStart: options.activationStart ?? 0,
    };

    const environment: VitalsEnvironment = {
        supports: (entryType) => supported.has(entryType),
        observe(entryType, handler) {
            observers.set(entryType, handler);
            return () => observers.delete(entryType);
        },
        now: () => state.now,
        isPrerendering: () => state.prerendering,
        isHidden: () => state.hidden,
        activationStart: () => state.activationStart,
        navigationType: () => options.navigationType ?? "navigate",
        onHidden(handler) {
            hiddenHandlers.add(handler);
            return () => hiddenHandlers.delete(handler);
        },
        onActivated(handler) {
            activatedHandlers.add(handler);
            return () => activatedHandlers.delete(handler);
        },
        onRestored(handler) {
            restoredHandlers.add(handler);
            return () => restoredHandlers.delete(handler);
        },
        onFirstInput(handler) {
            inputHandlers.add(handler);
            return () => inputHandlers.delete(handler);
        },
        afterNextPaint(handler) {
            paints.push(handler);
        },
    };

    return {
        environment,
        state,
        push(entryType: string, ...entries: unknown[]) {
            observers.get(entryType)?.(entries);
        },
        hide() {
            hiddenHandlers.forEach((handler) => handler());
        },
        activate() {
            state.prerendering = false;
            activatedHandlers.forEach((handler) => handler());
        },
        restore(timeStamp: number) {
            restoredHandlers.forEach((handler) => handler(timeStamp));
        },
        firstInput() {
            inputHandlers.forEach((handler) => handler());
        },
        paint() {
            paints.splice(0).forEach((handler) => handler());
        },
        observing: () => Array.from(observers.keys()),
    };
}

function collect(options?: FakeOptions) {
    const fake = fakeEnvironment(options);
    const reports: VitalsReport[] = [];
    const vitals = startVitals((report) => reports.push(report), fake.environment);
    return { ...fake, reports, vitals };
}

describe("rateMetric", () => {
    it.each([
        ["LCP", 2500, "good"],
        ["LCP", 2501, "needs-improvement"],
        ["LCP", 4000, "needs-improvement"],
        ["LCP", 4001, "poor"],
        ["INP", 200, "good"],
        ["INP", 500, "needs-improvement"],
        ["INP", 501, "poor"],
        ["CLS", 0.1, "good"],
        ["CLS", 0.25, "needs-improvement"],
        ["CLS", 0.26, "poor"],
    ] as const)("rates %s %s as %s", (metric, value, rating) => {
        expect(rateMetric(metric, value)).toBe(rating);
    });
});

describe("describeTarget", () => {
    it("keeps only the tag, the id and a few classes", () => {
        expect(describeTarget(element("IMG", "hero", "a b c d e"))).toBe("img#hero.a.b.c");
    });

    it("never carries text, attributes or unsafe tokens", () => {
        expect(describeTarget(element("a", "user@example.com", "ok bad!token"))).toBe("a.ok");
    });

    it("bounds the length", () => {
        const long = "x".repeat(80);
        expect(describeTarget(element("div", long, `${long} ${long}`))?.length).toBe(100);
    });

    it("ignores anything that is not an element", () => {
        expect(describeTarget(null)).toBeUndefined();
        expect(describeTarget({ nodeType: 3 })).toBeUndefined();
    });
});

describe("computeCls", () => {
    it("is zero without shifts and ignores shifts caused by input", () => {
        expect(computeCls([]).value).toBe(0);
        expect(computeCls([shift(100, 0.5, true)]).value).toBe(0);
    });

    it("sums shifts that are less than 1 s apart", () => {
        expect(
            computeCls([shift(100, 0.02), shift(900, 0.03), shift(1700, 0.04)]).value,
        ).toBeCloseTo(0.09, 10);
    });

    it("starts a new window after a gap of 1 s and keeps the largest", () => {
        const result = computeCls([shift(100, 0.05), shift(1200, 0.02), shift(1900, 0.01)]);
        expect(result.value).toBeCloseTo(0.05, 10);
    });

    it("caps a window at 5 s", () => {
        const entries = [0, 900, 1800, 2700, 3600, 4500, 5400].map((time) => shift(time, 0.01));
        expect(computeCls(entries).value).toBeCloseTo(0.06, 10);
    });

    it("names the element of the largest shift in the worst window", () => {
        const entries: LayoutShiftEntryLike[] = [
            {
                ...shift(100, 0.02),
                sources: [
                    {
                        node: element("p"),
                        previousRect: { width: 10, height: 10 },
                        currentRect: { width: 10, height: 10 },
                    },
                ],
            },
            {
                ...shift(300, 0.08),
                sources: [
                    {
                        node: element("span"),
                        previousRect: { width: 5, height: 5 },
                        currentRect: { width: 5, height: 5 },
                    },
                    {
                        node: element("img", "", "hero"),
                        previousRect: { width: 100, height: 100 },
                        currentRect: { width: 100, height: 120 },
                    },
                ],
            },
        ];
        expect(computeCls(entries).target).toBe("img.hero");
    });
});

describe("computeLcp", () => {
    it("returns null without candidates", () => {
        expect(computeLcp([])).toBeNull();
    });

    it("takes the last candidate before the page was frozen", () => {
        const entries = [
            { startTime: 800, element: element("h1") },
            { startTime: 1500, element: element("img", "", "hero") },
            { startTime: 3000, element: element("div") },
        ];
        expect(computeLcp(entries, { frozenAt: 2000 })).toEqual({
            value: 1500,
            target: "img.hero",
        });
    });

    it("counts from the activation of a prepared page", () => {
        expect(computeLcp([{ startTime: 900 }], { activationStart: 700 })?.value).toBe(200);
        expect(computeLcp([{ startTime: 300 }], { activationStart: 700 })?.value).toBe(0);
    });

    it("has no candidate when the page was frozen first", () => {
        expect(computeLcp([{ startTime: 500 }], { frozenAt: 0 })).toBeNull();
    });
});

describe("createInteractionTracker", () => {
    it("has no result without interactions and ignores entries without an id", () => {
        const tracker = createInteractionTracker();
        tracker.record({ ...interaction(0, 900) });
        expect(tracker.result()).toBeNull();
    });

    it("uses the slowest entry of each interaction", () => {
        const tracker = createInteractionTracker();
        tracker.record(interaction(1, 80, "pointerdown"));
        tracker.record(interaction(1, 240, "click"));
        tracker.record(interaction(2, 120));
        const result = tracker.result();
        expect(result?.value).toBe(240);
        expect(result?.detail.eventType).toBe("click");
        expect(result?.target).toBe("button#buy.btn.btn-primary");
    });

    it("splits the latency into delay, processing and presentation", () => {
        const tracker = createInteractionTracker();
        tracker.record(interaction(1, 150));
        expect(tracker.result()?.detail).toEqual({
            eventType: "click",
            inputDelay: 10,
            processingTime: 50,
            presentationDelay: 90,
        });
    });

    it("skips one interaction per 50 recorded, so 100 land on the third slowest", () => {
        const tracker = createInteractionTracker();
        for (let id = 1; id <= 100; id += 1) {
            tracker.record(interaction(id, id));
        }
        expect(tracker.result()?.value).toBe(98);
    });

    it("keeps the worst ten only", () => {
        const tracker = createInteractionTracker();
        for (let id = 1; id <= 30; id += 1) {
            tracker.record(interaction(id, id * 10));
        }
        expect(tracker.result()?.value).toBe(300);
    });
});

describe("startVitals", () => {
    it("emits each metric once the page is hidden", () => {
        const { push, hide, reports } = collect();
        push("largest-contentful-paint", { startTime: 1800, element: element("img", "", "hero") });
        push("layout-shift", shift(500, 0.05));
        push("event", interaction(1, 320));
        expect(reports).toEqual([]);

        hide();

        expect(reports.map((report) => report.metric)).toEqual(["LCP", "INP", "CLS"]);
        expect(reports[0]).toMatchObject({
            value: 1800,
            rating: "good",
            navigation: "navigate",
            target: "img.hero",
        });
        expect(reports[1]).toMatchObject({ value: 320, rating: "needs-improvement" });
        expect(reports[1]?.detail?.eventType).toBe("click");
        expect(reports[2]).toMatchObject({ value: 0.05, rating: "good" });
    });

    it("does not repeat a value that was already sent", () => {
        const { push, hide, reports } = collect();
        push("largest-contentful-paint", { startTime: 1000 });
        hide();
        const sent = reports.length;
        hide();
        expect(reports).toHaveLength(sent);
    });

    it("does not emit a metric the browser does not expose", () => {
        const { push, hide, reports, observing } = collect({
            supported: ["largest-contentful-paint", "layout-shift"],
        });
        push("largest-contentful-paint", { startTime: 1000 });
        hide();
        expect(observing()).not.toContain("event");
        expect(reports.map((report) => report.metric)).toEqual(["LCP", "CLS"]);
    });

    it("emits no INP when nothing was interacted with", () => {
        const { push, hide, reports } = collect();
        push("largest-contentful-paint", { startTime: 1000 });
        hide();
        expect(reports.map((report) => report.metric)).toEqual(["LCP", "CLS"]);
    });

    it("stops taking LCP candidates after the first input", () => {
        const { push, hide, reports, state, firstInput } = collect();
        push("largest-contentful-paint", { startTime: 900 });
        state.now = 1000;
        firstInput();
        push("largest-contentful-paint", { startTime: 4000 });
        hide();
        expect(reports.find((report) => report.metric === "LCP")?.value).toBe(900);
    });

    it("has no LCP for a page that was opened in the background", () => {
        const { push, hide, reports } = collect({ hidden: true });
        push("largest-contentful-paint", { startTime: 1000 });
        hide();
        expect(reports.map((report) => report.metric)).toEqual(["CLS"]);
    });

    it("reports a reload as such", () => {
        const { push, hide, reports } = collect({ navigationType: "reload" });
        push("largest-contentful-paint", { startTime: 1000 });
        hide();
        expect(reports[0]?.navigation).toBe("reload");
    });

    describe("prepared pages", () => {
        it("emits nothing for a page that is still being prepared", () => {
            const { push, hide, reports } = collect({ prerendering: true });
            push("largest-contentful-paint", { startTime: 400 });
            hide();
            expect(reports).toEqual([]);
        });

        it("counts from the moment the visitor opens the page", () => {
            const { push, hide, activate, state, reports } = collect({ prerendering: true });
            push("largest-contentful-paint", { startTime: 900, element: element("h1") });
            state.activationStart = 700;
            activate();
            hide();
            expect(reports[0]).toMatchObject({
                metric: "LCP",
                value: 200,
                navigation: "prerender",
            });
        });

        it("identifies a page the browser had already prepared", () => {
            const { push, hide, reports } = collect({ activationStart: 500 });
            push("largest-contentful-paint", { startTime: 800 });
            hide();
            expect(reports[0]).toMatchObject({ value: 300, navigation: "prerender" });
        });
    });

    describe("restored pages", () => {
        it("starts a new visit with its own metrics", () => {
            const { push, hide, restore, paint, state, reports } = collect();
            push("largest-contentful-paint", { startTime: 1500 });
            push("layout-shift", shift(200, 0.2));
            push("event", interaction(1, 600));
            hide();
            reports.length = 0;

            state.now = 50_000;
            restore(49_000);
            push("layout-shift", shift(49_500, 0.01));
            push("event", { ...interaction(2, 90), startTime: 49_600 });
            state.now = 49_080;
            paint();
            hide();

            expect(
                reports.map((report) => [report.metric, report.value, report.navigation]),
            ).toEqual([
                ["LCP", 80, "back-forward-cache"],
                ["INP", 90, "back-forward-cache"],
                ["CLS", 0.01, "back-forward-cache"],
            ]);
        });

        it("ignores entries from before the restore", () => {
            const { push, hide, restore, paint, state, reports } = collect();
            state.now = 10_000;
            restore(9_000);
            push("layout-shift", shift(100, 0.4));
            state.now = 9_050;
            paint();
            hide();
            expect(reports.find((report) => report.metric === "CLS")?.value).toBe(0);
        });
    });

    it("stops observing", () => {
        const { vitals, observing, hide, reports } = collect();
        vitals.stop();
        hide();
        expect(observing()).toEqual([]);
        expect(reports).toEqual([]);
    });
});
