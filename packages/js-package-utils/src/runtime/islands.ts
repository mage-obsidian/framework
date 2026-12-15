// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
/**
 * Framework island runtime — the browser side of `renderVueComponent`.
 *
 * PHP emits a marker per component
 * (`<div data-mage-island data-component data-props data-strategy>`), optionally
 * carrying the component's server-rendered initial state; this module turns each
 * marker into a mounted Vue app. Every island is its own app (preserving
 * isolation), but the Vue runtime and the i18n plugin are loaded once per page
 * and shared, and "visible" islands hydrate only when they enter the viewport —
 * so below-the-fold components cost nothing until scrolled to.
 *
 * All side effects (dynamic import, app creation, plugin wiring, viewport
 * observation) are injected, so the discovery/hydration logic is unit-testable
 * in Node without a DOM, a bundler, or Vue. The concrete wiring lives in the
 * module's `web/js/islands.ts`.
 */

import { MutationPhase } from "./mutationEvent.ts";

// Set synchronously before the async import so a second observer callback for
// the same element is a no-op (dataset key for `data-mage-island-mounted`).
const MOUNTED_FLAG = "mageIslandMounted";

const READY_FLAG = "mageIslandReady";

export const IslandStrategy = {
    Eager: "eager",
    Visible: "visible",
} as const;

export type IslandStrategy = (typeof IslandStrategy)[keyof typeof IslandStrategy];

const GENERATED_SEGMENTS = ["/generated/", "/vite_generated/"];

export function componentKey(source: string): string | null {
    for (const segment of GENERATED_SEGMENTS) {
        const at = source.indexOf(segment);
        if (at === -1) {
            continue;
        }
        const name = source
            .slice(at + segment.length)
            .split(/[?#]/)[0]
            .replace(/(?:\.min)?\.js$/, "");
        if (name === "" || name.includes("..")) {
            return null;
        }
        return name;
    }
    return null;
}

export function resolveStrategy(value: string | undefined): IslandStrategy {
    return value === IslandStrategy.Eager || value === IslandStrategy.Visible
        ? value
        : IslandStrategy.Visible;
}

export class UnknownIslandComponent extends Error {
    readonly requested: string;

    constructor(requested: string) {
        super(`Island component "${requested}" is not part of this theme's build.`);
        this.name = "UnknownIslandComponent";
        this.requested = requested;
    }
}

export interface IslandElement {
    dataset: Record<string, string | undefined>;
}

interface AppLike {
    mount(el: unknown): unknown;
}

export interface IslandAnnouncement {
    component: string;
    strategy: string;
    element: IslandElement;
    durationMs?: number;
    error?: unknown;
}

export type ComponentLoader = () => Promise<{ default?: unknown }>;

interface HydrateDeps {
    resolveComponent(name: string): ComponentLoader | undefined;
    /**
     * `hydrate` tells the factory which Vue entry point to use. Adopting server
     * markup needs `createSSRApp`; a container about to be cleared needs
     * `createApp`, which otherwise warns that it found nothing to hydrate.
     */
    createApp(component: unknown, props: Record<string, unknown>, hydrate: boolean): AppLike;
    configureApp(app: AppLike): void;
    clearContainer?(element: IslandElement): void;
    /** Opaque state captured before mounting, handed back to `onMounted`. */
    snapshot?(element: IslandElement): unknown;
    onMounted?(element: IslandElement, snapshot: unknown): void;
    announce?(phase: MutationPhase, detail: IslandAnnouncement): void;
    now?(): number;
    dev?: boolean;
}

interface DiscoverDeps extends HydrateDeps {
    observe(element: IslandElement, onVisible: () => void): void;
}

function warnMountFailure(
    deps: HydrateDeps,
    source: string,
    error: unknown,
    element: IslandElement,
): void {
    if (!deps.dev) {
        return;
    }
    const label = source ? (componentKey(source) ?? source) : "(missing data-component)";
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[MageObsidian] Failed to mount island "${label}": ${reason}`, error, element);
}

/**
 * Mount a single island. Idempotent: the first call claims the element and
 * later calls return immediately, so re-observation never double-mounts.
 *
 * @throws Error When the marker has no `data-component`.
 */
export async function hydrateIsland(
    element: IslandElement,
    deps: HydrateDeps,
): Promise<AppLike | undefined> {
    if (element.dataset[MOUNTED_FLAG]) {
        return undefined;
    }
    element.dataset[MOUNTED_FLAG] = "1";

    const source = element.dataset.component;
    if (!source) {
        const missingError = new Error("Island marker is missing data-component.");
        warnMountFailure(deps, "", missingError, element);
        throw missingError;
    }

    const strategy = resolveStrategy(element.dataset.strategy);
    const clock = deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : 0));
    const startedAt = deps.announce ? clock() : 0;
    deps.announce?.(MutationPhase.Before, { component: source, strategy, element });

    const name = componentKey(source);
    const load = name === null ? undefined : deps.resolveComponent(name);
    if (!load) {
        const unknownError = new UnknownIslandComponent(source);
        deps.announce?.(MutationPhase.Failed, {
            component: source,
            strategy,
            element,
            error: unknownError,
        });
        warnMountFailure(deps, source, unknownError, element);
        return undefined;
    }

    let app: AppLike;
    try {
        const module = await load();
        const component = module.default ?? module;
        const props = element.dataset.props ? JSON.parse(element.dataset.props) : {};

        // Presence, not truth: PHP emits `data-hydrate` with no value, and the
        // DOM reports a valueless attribute as the empty string — which is
        // falsy, so testing the value threw away the server markup of every
        // island that asked to be adopted.
        const hydrate = element.dataset.hydrate !== undefined;
        // Captured before the container is cleared: the baseline is what the page
        // painted, not what is left after a placeholder is thrown away.
        const snapshot = deps.snapshot?.(element);
        if (!hydrate) {
            deps.clearContainer?.(element);
        }

        app = deps.createApp(component, props, hydrate);
        deps.configureApp(app);
        app.mount(element);
        element.dataset[READY_FLAG] = "1";
        // Read back before yielding to the event loop, so what is compared is what
        // hydration did and not what a later reactive effect changed.
        deps.onMounted?.(element, snapshot);
    } catch (error) {
        deps.announce?.(MutationPhase.Failed, { component: source, strategy, element, error });
        warnMountFailure(deps, source, error, element);
        throw error;
    }

    deps.announce?.(MutationPhase.After, {
        component: source,
        strategy,
        element,
        durationMs: clock() - startedAt,
    });
    return app;
}

export function hydrateAll(elements: Iterable<IslandElement>, deps: DiscoverDeps): void {
    const mountSafely = (element: IslandElement): void => {
        void hydrateIsland(element, deps).catch(() => undefined);
    };

    for (const element of elements) {
        if (resolveStrategy(element.dataset.strategy) === IslandStrategy.Eager) {
            mountSafely(element);
        } else {
            try {
                deps.observe(element, () => {
                    mountSafely(element);
                });
            } catch (error) {
                warnMountFailure(deps, element.dataset.component ?? "", error, element);
            }
        }
    }
}
