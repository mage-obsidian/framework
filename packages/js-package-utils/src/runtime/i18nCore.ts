// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { PageConfig, readPageConfig } from "./pageConfig.ts";

export interface I18nConfig {
    locale?: string;
    dictionaryUrl?: string;
    fallbackLocales?: string[];
    fallbackDictionaryUrls?: string[];
}

export interface ResolvedI18nConfig {
    locale: string;
    dictionaryUrl: string | null;
    fallbackLocales?: string[];
    fallbackDictionaryUrls?: string[];
}

interface I18nScope {
    __MAGE_OBSIDIAN_I18N__?: I18nConfig;
}

export type Dictionary = Record<string, string>;

export interface I18nStateAdapter {
    getDictionary(): Dictionary;
    setDictionary(next: Dictionary): void;
    getReady(): boolean;
    setReady(next: boolean): void;
}

declare global {
    interface Window {
        __MAGE_OBSIDIAN_I18N__?: I18nConfig;
    }
}

const PLACEHOLDER = /%(\d+)/g;

export const DEFAULT_LOCALE = "en_US";

export function interpolate(text: string, args: unknown[] = []): string {
    if (typeof text !== "string" || !args || args.length === 0) {
        return text;
    }
    return text.replace(PLACEHOLDER, (match, index) => {
        const value = args[Number(index) - 1];
        return value === undefined ? match : String(value);
    });
}

export function translatePhrase(
    dictionary: Dictionary | null | undefined,
    phrase: string,
    args: unknown[] = [],
): string {
    const dict = dictionary && typeof dictionary === "object" ? dictionary : {};
    const translated = Object.prototype.hasOwnProperty.call(dict, phrase) ? dict[phrase] : phrase;
    return interpolate(translated, args);
}

function nonEmptyStrings(input: unknown): string[] {
    return Array.isArray(input)
        ? input.filter((item): item is string => typeof item === "string" && item.trim() !== "")
        : [];
}

export function readI18nConfig(
    scope: I18nScope | undefined = typeof window !== "undefined" ? window : undefined,
): ResolvedI18nConfig {
    const config = readPageConfig(PageConfig.I18n, scope) as I18nConfig | null | undefined;
    const fallbackLocales = nonEmptyStrings(config?.fallbackLocales);
    const fallbackDictionaryUrls = nonEmptyStrings(config?.fallbackDictionaryUrls);
    return {
        locale: (config && config.locale) || DEFAULT_LOCALE,
        dictionaryUrl: (config && config.dictionaryUrl) || null,
        ...(fallbackLocales.length > 0 ? { fallbackLocales } : {}),
        ...(fallbackDictionaryUrls.length > 0 ? { fallbackDictionaryUrls } : {}),
    };
}

const dictionaryCache = new Map<string, Promise<Dictionary>>();

export function loadDictionary(
    url: string | null | undefined,
    fetchImpl: typeof fetch | undefined = typeof fetch !== "undefined" ? fetch : undefined,
): Promise<Dictionary> {
    if (!url) {
        return Promise.resolve({});
    }
    if (!dictionaryCache.has(url)) {
        if (typeof fetchImpl !== "function") {
            return Promise.resolve({});
        }
        const promise: Promise<Dictionary> = fetchImpl(url)
            .then((res) => (res && res.ok ? res.json() : {}))
            .then((data: unknown): Dictionary =>
                data && typeof data === "object" && !Array.isArray(data)
                    ? (data as Dictionary)
                    : {},
            )
            .catch((): Dictionary => ({}));
        dictionaryCache.set(url, promise);
    }
    return dictionaryCache.get(url)!;
}

export async function loadDictionaryChain(
    primaryUrl: string | null | undefined,
    fallbackUrls: string[] = [],
    fetchImpl: typeof fetch | undefined = typeof fetch !== "undefined" ? fetch : undefined,
): Promise<Dictionary> {
    const uniqueFallbacks = fallbackUrls.filter(
        (url, index) => Boolean(url) && url !== primaryUrl && fallbackUrls.indexOf(url) === index,
    );
    const [primary, ...fallbacks] = await Promise.all([
        loadDictionary(primaryUrl, fetchImpl),
        ...uniqueFallbacks.map((url) => loadDictionary(url, fetchImpl)),
    ]);

    const merged: Dictionary = {};
    for (let index = fallbacks.length - 1; index >= 0; index--) {
        Object.assign(merged, fallbacks[index]);
    }
    Object.assign(merged, primary);
    return merged;
}

export function _resetDictionaryCache(): void {
    dictionaryCache.clear();
}

let rawDictionary: Dictionary = {};
let rawReady = false;

let stateAdapter: I18nStateAdapter = {
    getDictionary: () => rawDictionary,
    setDictionary: (next) => {
        rawDictionary = next;
    },
    getReady: () => rawReady,
    setReady: (next) => {
        rawReady = next;
    },
};

const listeners = new Set<() => void>();
let activeLoadPromise: Promise<Dictionary> | null = null;
let loadGeneration = 0;

function notifyListeners(): void {
    const snapshot = Array.from(listeners);
    for (const listener of snapshot) {
        listener();
    }
}

export function bindI18nStateAdapter(nextAdapter: I18nStateAdapter): void {
    const currentDict = stateAdapter.getDictionary();
    const currentReady = stateAdapter.getReady();
    stateAdapter = nextAdapter;
    stateAdapter.setDictionary(currentDict);
    stateAdapter.setReady(currentReady);
}

export function subscribeI18n(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function ensureI18nStoreLoaded(
    scope?: I18nScope,
    fetchImpl?: typeof fetch,
): Promise<Dictionary> {
    if (activeLoadPromise !== null) {
        return activeLoadPromise;
    }
    const generation = ++loadGeneration;
    const config = readI18nConfig(scope);
    const fallbackUrls = config.fallbackDictionaryUrls ?? [];
    if (!config.dictionaryUrl && fallbackUrls.length === 0) {
        stateAdapter.setDictionary({});
        stateAdapter.setReady(true);
        notifyListeners();
        activeLoadPromise = Promise.resolve({});
        return activeLoadPromise;
    }

    stateAdapter.setReady(false);
    activeLoadPromise = loadDictionaryChain(config.dictionaryUrl, fallbackUrls, fetchImpl).then(
        (loaded) => {
            if (generation === loadGeneration) {
                stateAdapter.setDictionary(loaded);
                stateAdapter.setReady(true);
                notifyListeners();
            }
            return loaded;
        },
    );

    return activeLoadPromise;
}

export const i18n = {
    get ready(): boolean {
        void ensureI18nStoreLoaded();
        return stateAdapter.getReady();
    },
    get locale(): string {
        return readI18nConfig().locale;
    },
    get dictionary(): Dictionary {
        void ensureI18nStoreLoaded();
        return stateAdapter.getDictionary();
    },
    whenReady(): Promise<Dictionary> {
        return ensureI18nStoreLoaded();
    },
    $t(phrase: string, ...args: unknown[]): string {
        void ensureI18nStoreLoaded();
        return translatePhrase(stateAdapter.getDictionary(), phrase, args);
    },
};

export function _resetI18nFacade(): void {
    loadGeneration += 1;
    activeLoadPromise = null;
    rawDictionary = {};
    rawReady = false;
    stateAdapter.setDictionary({});
    stateAdapter.setReady(false);
}
