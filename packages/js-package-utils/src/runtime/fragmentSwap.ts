// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { hydrateAll, type IslandElement } from "./islands.ts";
import { createFragmentStyleAdopter, type FragmentStyleAdopter } from "./fragmentStyleAdopter.ts";

export { createFragmentStyleAdopter, DATA_MAGE_OBSIDIAN_STYLE } from "./fragmentStyleAdopter.ts";

export type IslandDiscoverDeps = Parameters<typeof hydrateAll>[1];

const ISLAND_SELECTOR = "[data-mage-island]";
const MOUNTED_SENTINEL_ATTR = "data-mo-mounted";
const URL_BEARING_ATTRS = new Set([
    "href",
    "src",
    "action",
    "formaction",
    "xlink:href",
    "poster",
    "background",
]);
const UNSAFE_SCHEME_PATTERN = /^(?:javascript|vbscript|data:text\/html):/i;

const claimedIslands = new WeakSet<object>();

function stripControlAndSpace(raw: string): string {
    let out = "";
    for (let i = 0; i < raw.length; i++) {
        const code = raw.charCodeAt(i);
        if (code > 0x20) {
            out += raw[i];
        }
    }
    return out;
}

function isUnsafeExecutableUrl(value: string): boolean {
    const collapsed = stripControlAndSpace(value);
    return UNSAFE_SCHEME_PATTERN.test(collapsed);
}

export function sanitizeFragmentRoot(root: ParentNode): void {
    for (const script of Array.from(root.querySelectorAll("script"))) {
        script.remove();
    }

    const elements: Element[] = [];
    if ("attributes" in root && (root as unknown as Element).nodeType === 1) {
        elements.push(root as unknown as Element);
    }
    for (const el of Array.from(root.querySelectorAll("*"))) {
        elements.push(el);
    }

    for (const el of elements) {
        for (const attr of Array.from(el.attributes)) {
            const lower = attr.name.toLowerCase();
            if (lower.startsWith("on")) {
                el.removeAttribute(attr.name);
                continue;
            }
            if (URL_BEARING_ATTRS.has(lower) && isUnsafeExecutableUrl(attr.value)) {
                el.removeAttribute(attr.name);
            }
        }
        if (el.tagName.toUpperCase() === "TEMPLATE") {
            const tpl = el as HTMLTemplateElement;
            if (tpl.content) {
                sanitizeFragmentRoot(tpl.content);
            }
        }
    }
}

export function parseInertFragment(
    html: string,
    ownerDocument: Document = document,
): { inertDocument: Document; fragment: DocumentFragment } {
    const inertDocument = ownerDocument.implementation.createHTMLDocument("");
    const template = inertDocument.createElement("template");
    template.innerHTML = html;
    return { inertDocument, fragment: template.content };
}

function collectUnmountedIslands(region: ParentNode): (Element & IslandElement)[] {
    const candidates: Element[] = [];
    if ("hasAttribute" in region && (region as unknown as Element).nodeType === 1) {
        const asEl = region as unknown as Element;
        if (asEl.hasAttribute("data-mage-island")) {
            candidates.push(asEl);
        }
    }
    if (typeof region.querySelectorAll === "function") {
        for (const found of Array.from(region.querySelectorAll(ISLAND_SELECTOR))) {
            candidates.push(found);
        }
    }

    const fresh: (Element & IslandElement)[] = [];
    for (const candidate of candidates) {
        const island = candidate as unknown as Element & IslandElement;
        if (
            claimedIslands.has(candidate) ||
            candidate.hasAttribute(MOUNTED_SENTINEL_ATTR) ||
            island.dataset?.mageIslandMounted === "1"
        ) {
            continue;
        }
        claimedIslands.add(candidate);
        candidate.setAttribute(MOUNTED_SENTINEL_ATTR, "1");
        fresh.push(island);
    }
    return fresh;
}

export interface FragmentLifecycleDeps {
    loadIslandDeps: () => Promise<IslandDiscoverDeps> | IslandDiscoverDeps;
    styleAdopter?: FragmentStyleAdopter;
}

export interface SwapRegionOptions {
    styleAdopter?: FragmentStyleAdopter;
    mount?: (region: ParentNode) => Promise<void> | void;
}

export function createFragmentLifecycle(deps: FragmentLifecycleDeps) {
    async function mountIslands(region: ParentNode = document): Promise<void> {
        const doc =
            (region as Node).ownerDocument ??
            (typeof (region as Document).createElement === "function"
                ? (region as Document)
                : typeof document !== "undefined"
                  ? document
                  : undefined);
        const adopter = deps.styleAdopter ?? createFragmentStyleAdopter(doc);
        adopter.adoptFromRoot(region);

        const markers = collectUnmountedIslands(region);
        if (markers.length === 0) {
            return;
        }
        const resolvedDeps = await deps.loadIslandDeps();
        hydrateAll(markers, resolvedDeps);
    }

    async function swapRegion(
        target: Element,
        source: string | DocumentFragment | Node,
        options: SwapRegionOptions = {},
    ): Promise<void> {
        const ownerDoc = target.ownerDocument ?? document;
        const adopter =
            options.styleAdopter ?? deps.styleAdopter ?? createFragmentStyleAdopter(ownerDoc);

        let prepared: DocumentFragment;
        if (typeof source === "string") {
            const { fragment } = parseInertFragment(source, ownerDoc);
            sanitizeFragmentRoot(fragment);
            adopter.adoptFromRoot(fragment);
            prepared = ownerDoc.importNode(fragment, true);
        } else {
            const container = ownerDoc.createDocumentFragment();
            if (source.nodeType === 11) {
                container.appendChild(source.cloneNode(true));
            } else {
                container.appendChild(ownerDoc.importNode(source, true));
            }
            sanitizeFragmentRoot(container);
            adopter.adoptFromRoot(container);
            prepared = container;
        }

        target.replaceChildren(prepared);
        const runMount = options.mount ?? mountIslands;
        await runMount(target);
    }

    return { mountIslands, swapRegion };
}
