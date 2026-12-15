// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
export const DATA_MAGE_OBSIDIAN_STYLE = "data-mage-obsidian-style";

interface ConstructableStyleSheet {
    replaceSync(text: string): void;
}

type StyleSheetConstructor = new () => ConstructableStyleSheet;

interface AdoptableDocument {
    adoptedStyleSheets?: ConstructableStyleSheet[];
    defaultView?: { CSSStyleSheet?: StyleSheetConstructor } | null;
    head?: { appendChild(node: unknown): unknown } | null;
    documentElement?: { appendChild(node: unknown): unknown } | null;
    createElement?(tagName: string): {
        setAttribute(name: string, value: string): void;
        appendChild(node: unknown): unknown;
        textContent: string | null;
    };
    createTextNode?(data: string): unknown;
}

export interface FragmentStyleCarrier {
    getAttribute(name: string): string | null;
    removeAttribute?(name: string): void;
    tagName?: string;
    remove?(): void;
}

export interface FragmentStyleRoot {
    querySelectorAll?(selector: string): Iterable<FragmentStyleCarrier>;
}

export interface FragmentStyleAdopter {
    adoptCss(css: string, attributes?: Record<string, string>): boolean;
    adoptFromRoot(root: FragmentStyleRoot | null | undefined): number;
    hasAdopted(css: string): boolean;
}

const adoptedPerDocument = new WeakMap<object, Set<string>>();

export function hashStyleContent(css: string): string {
    let hash = 0x811c9dc5;
    for (let index = 0; index < css.length; index++) {
        hash ^= css.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
}

function getAdoptedSet(targetDoc: object): Set<string> {
    let set = adoptedPerDocument.get(targetDoc);
    if (!set) {
        set = new Set<string>();
        adoptedPerDocument.set(targetDoc, set);
    }
    return set;
}

function resolveStyleSheetCtor(doc: AdoptableDocument): StyleSheetConstructor | undefined {
    const viewCtor = doc.defaultView?.CSSStyleSheet;
    if (typeof viewCtor === "function") {
        return viewCtor;
    }
    const globalCtor = (globalThis as unknown as { CSSStyleSheet?: StyleSheetConstructor })
        .CSSStyleSheet;
    return typeof globalCtor === "function" ? globalCtor : undefined;
}

function applyViaCssom(doc: AdoptableDocument, css: string): boolean {
    const SheetCtor = resolveStyleSheetCtor(doc);
    if (!SheetCtor || !("adoptedStyleSheets" in doc) || !Array.isArray(doc.adoptedStyleSheets)) {
        return false;
    }
    try {
        const sheet = new SheetCtor();
        if (typeof sheet.replaceSync !== "function") {
            return false;
        }
        sheet.replaceSync(css);
        doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
        return true;
    } catch {
        return false;
    }
}

function applyViaFallbackStyleElement(
    doc: AdoptableDocument,
    css: string,
    hash: string,
    attributes: Record<string, string>,
): boolean {
    const host = doc.head ?? doc.documentElement;
    if (!host || typeof doc.createElement !== "function") {
        return false;
    }
    const styleEl = doc.createElement("style");
    for (const [key, value] of Object.entries(attributes)) {
        if (!key.toLowerCase().startsWith("on")) {
            styleEl.setAttribute(key, value);
        }
    }
    styleEl.setAttribute("data-mo-adopted-hash", hash);
    if (typeof doc.createTextNode === "function") {
        styleEl.appendChild(doc.createTextNode(css));
    } else {
        styleEl.textContent = css;
    }
    host.appendChild(styleEl);
    return true;
}

export function createFragmentStyleAdopter(
    targetDocument: Document | undefined = typeof document !== "undefined" ? document : undefined,
): FragmentStyleAdopter {
    const doc = targetDocument as unknown as AdoptableDocument | undefined;
    const localHashes = new Set<string>();
    const hashes = doc && typeof doc === "object" ? getAdoptedSet(doc) : localHashes;

    function adoptCss(css: string, attributes: Record<string, string> = {}): boolean {
        const normalized = typeof css === "string" ? css.trim() : "";
        if (normalized === "" || !doc) {
            return false;
        }
        const key = `${hashStyleContent(normalized)}:${normalized.length}`;
        if (hashes.has(key)) {
            return false;
        }
        const applied =
            applyViaCssom(doc, normalized) ||
            applyViaFallbackStyleElement(doc, normalized, key, attributes);
        if (applied) {
            hashes.add(key);
        }
        return applied;
    }

    function hasAdopted(css: string): boolean {
        const normalized = typeof css === "string" ? css.trim() : "";
        if (normalized === "") {
            return false;
        }
        return hashes.has(`${hashStyleContent(normalized)}:${normalized.length}`);
    }

    function adoptFromRoot(root: FragmentStyleRoot | null | undefined): number {
        if (!root) {
            return 0;
        }
        const carriers: FragmentStyleCarrier[] = [];
        const maybeSelf = root as unknown as Partial<FragmentStyleCarrier>;
        if (typeof maybeSelf.getAttribute === "function") {
            const own = maybeSelf.getAttribute(DATA_MAGE_OBSIDIAN_STYLE);
            if (own !== null) {
                carriers.push(maybeSelf as FragmentStyleCarrier);
            }
        }
        if (typeof root.querySelectorAll === "function") {
            for (const item of root.querySelectorAll(`[${DATA_MAGE_OBSIDIAN_STYLE}]`)) {
                carriers.push(item);
            }
        }
        let count = 0;
        for (const carrier of carriers) {
            const payload = carrier.getAttribute(DATA_MAGE_OBSIDIAN_STYLE);
            if (payload !== null && adoptCss(payload)) {
                count += 1;
            }
            if (
                carrier.tagName?.toUpperCase() === "TEMPLATE" &&
                typeof carrier.remove === "function"
            ) {
                carrier.remove();
            } else {
                carrier.removeAttribute?.(DATA_MAGE_OBSIDIAN_STYLE);
            }
        }
        return count;
    }

    return { adoptCss, adoptFromRoot, hasAdopted };
}
