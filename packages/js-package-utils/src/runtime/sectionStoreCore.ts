// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
/**
 * Section store core — pure helpers for mirroring a set of server-pushed,
 * versioned "sections" into a reactive store backed by localStorage.
 *
 * This is the GENERIC mechanism, deliberately domain-agnostic: it knows how to
 * parse/merge/select sections, decide staleness, read a version cookie and
 * decide when to hydrate — but nothing about WHICH endpoint, cookie or storage
 * key a given integration uses. A binding (e.g. the Magento customer-data
 * adapter) supplies those and wraps these primitives with Vue/Pinia reactivity.
 *
 * Kept free of Vue, Pinia and the DOM so the parsing/merge/staleness rules are
 * unit-testable in isolation.
 */

import { PageConfig, readPageConfig } from "./pageConfig.ts";

export type SectionData = Record<string, unknown>;
export type SectionMap = Record<string, SectionData>;

export interface SectionLoadOptions {
    baseUrl?: string;
    forceNewTimestamp?: boolean;
}

export interface SectionRuntimeConfig {
    lifetimeSeconds: number;
    expirableSections: string[];
    sessionLifetimeSeconds: number;
    sessionSections: string[];
    requiredSections?: string[];
}

type SectionRuntimeGlobal = {
    lifetime?: unknown;
    expirable?: unknown;
    sessionLifetime?: unknown;
    sessionOnly?: unknown;
    required?: unknown;
};

interface SectionRuntimeScope {
    __MAGE_OBSIDIAN_SECTIONS__?: SectionRuntimeGlobal;
}

export interface SectionPrefetch {
    sections?: unknown;
    data?: unknown;
}

interface SectionPrefetchScope {
    __MAGE_OBSIDIAN_SECTION_PREFETCH__?: SectionPrefetch;
}

// Published by PHP on the page before the ESM runtime loads.
declare global {
    interface Window {
        __MAGE_OBSIDIAN_SECTIONS__?: SectionRuntimeGlobal;
        __MAGE_OBSIDIAN_SECTION_PREFETCH__?: SectionPrefetch;
        __MAGE_OBSIDIAN_REQUEST_DECORATORS__?: RequestDecorator[];
    }
}

export type RequestDecorator = (init: RequestInit, url: string) => RequestInit | void;

interface RequestDecoratorScope {
    __MAGE_OBSIDIAN_REQUEST_DECORATORS__?: RequestDecorator[];
}

function decoratorList(
    scope: RequestDecoratorScope = globalThis as unknown as RequestDecoratorScope,
): RequestDecorator[] {
    if (!Array.isArray(scope.__MAGE_OBSIDIAN_REQUEST_DECORATORS__)) {
        scope.__MAGE_OBSIDIAN_REQUEST_DECORATORS__ = [];
    }
    return scope.__MAGE_OBSIDIAN_REQUEST_DECORATORS__;
}

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!headers) {
        return out;
    }
    if (typeof Headers !== "undefined" && headers instanceof Headers) {
        headers.forEach((value, key) => {
            out[key] = value;
        });
        return out;
    }
    if (Array.isArray(headers)) {
        for (const [key, value] of headers) {
            out[key] = value;
        }
        return out;
    }
    for (const [key, value] of Object.entries(headers)) {
        if (value !== undefined) {
            out[key] = String(value);
        }
    }
    return out;
}

export function registerRequestDecorator(
    decorator: RequestDecorator,
    scope: RequestDecoratorScope = globalThis as unknown as RequestDecoratorScope,
): () => void {
    const list = decoratorList(scope);
    list.push(decorator);
    return () => {
        const index = list.indexOf(decorator);
        if (index !== -1) {
            list.splice(index, 1);
        }
    };
}

export function clearRequestDecorators(
    scope: RequestDecoratorScope = globalThis as unknown as RequestDecoratorScope,
): void {
    const list = decoratorList(scope);
    list.length = 0;
}

export function applyRequestDecorators(
    baseInit: RequestInit,
    url: string,
    scope: RequestDecoratorScope = globalThis as unknown as RequestDecoratorScope,
): RequestInit {
    let current: RequestInit = {
        ...baseInit,
        headers: headersToRecord(baseInit.headers),
    };
    const snapshot = Array.from(decoratorList(scope));
    for (const decorator of snapshot) {
        const next = decorator(current, url);
        if (next && typeof next === "object") {
            current = {
                ...current,
                ...next,
                headers:
                    next.headers !== undefined
                        ? {
                              ...headersToRecord(current.headers),
                              ...headersToRecord(next.headers),
                          }
                        : current.headers,
            };
        }
    }
    return current;
}

/**
 * Parse the raw section-storage JSON into a map of section objects. Tolerates
 * missing/corrupt input and drops non-object section values so the caller
 * always gets a clean `{ [section]: object }` map.
 */
export function parseSectionStorage(raw: string | null | undefined): SectionMap {
    if (typeof raw !== "string" || raw === "") {
        return {};
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return {};
    }

    return pickObjectEntries(parsed);
}

/**
 * Return a single section, or null when it is absent or not an object.
 */
export function selectSection(
    sections: SectionMap | null | undefined,
    name: string,
): SectionData | null {
    if (!sections || typeof sections !== "object") {
        return null;
    }
    const value = sections[name];
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as SectionData)
        : null;
}

/**
 * Overlay freshly loaded sections onto the current map (a section-load response
 * merges per section; non-object values are ignored).
 */
export function mergeSections(
    current: SectionMap | null | undefined,
    incoming: SectionMap | null | undefined,
): SectionMap {
    return { ...pickObjectEntries(current), ...pickObjectEntries(incoming) };
}

export function patchSection(
    sections: SectionMap | null | undefined,
    name: string,
    partial: SectionData,
): SectionMap {
    const current = pickObjectEntries(sections);
    if (!name) {
        return current;
    }
    return { ...current, [name]: { ...selectSection(current, name), ...partial } };
}

/**
 * Whether a section should be (re)fetched. A missing section is stale; a
 * section without a positive `data_id` is a client-side section that never
 * expires; with no positive lifetime nothing expires either. Otherwise it is
 * stale once `data_id + lifetime` has passed.
 */
export function isSectionStale(
    section: SectionData | null | undefined,
    lifetimeSeconds: number,
    nowSeconds: number,
): boolean {
    if (!section || typeof section !== "object") {
        return true;
    }

    const dataId = Number(section.data_id);
    if (!Number.isFinite(dataId) || dataId <= 0) {
        return false;
    }
    if (!Number.isFinite(lifetimeSeconds) || lifetimeSeconds <= 0) {
        return false;
    }

    return dataId + lifetimeSeconds <= nowSeconds;
}

/**
 * Build the section-load URL a binding uses to (re)load sections. `endpoint` is
 * supplied by the binding (this core is endpoint-agnostic). An empty name list
 * requests ALL sections by omitting the `sections` param — Magento's protocol
 * returns every section then and rejects a literal `sections=*` with 400.
 */
export function buildSectionLoadUrl(
    endpoint: string,
    sectionNames: string[],
    options: SectionLoadOptions = {},
): string {
    const { baseUrl = "/", forceNewTimestamp = false } = options;
    const names = Array.isArray(sectionNames) ? sectionNames.filter(Boolean) : [];
    const normalizedBase = baseUrl === "" ? "/" : baseUrl;
    const base = normalizedBase.endsWith("/") ? normalizedBase : `${normalizedBase}/`;
    const path = endpoint.startsWith("/") ? endpoint.slice(1) : endpoint;

    const params: string[] = [];
    if (names.length) {
        params.push(`sections=${names.join(",")}`);
    }
    params.push(`force_new_section_timestamp=${forceNewTimestamp ? "true" : "false"}`);

    return `${base}${path}?${params.join("&")}`;
}

/**
 * Read a single cookie value from a `document.cookie` string. Returns "" when
 * the cookie is absent. Kept pure (the binding passes `document.cookie` in) so
 * the version lookup is testable without a DOM.
 */
export function readCookie(cookieString: string | null | undefined, name: string): string {
    if (typeof cookieString !== "string" || cookieString === "" || !name) {
        return "";
    }
    for (const pair of cookieString.split(";")) {
        const index = pair.indexOf("=");
        if (index === -1) {
            continue;
        }
        if (pair.slice(0, index).trim() === name) {
            return decodeCookieValue(pair.slice(index + 1).trim());
        }
    }
    return "";
}

function decodeCookieValue(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

/**
 * Whether the store must hydrate sections from the server on init.
 *
 * A binding bumps a version (e.g. Magento's `private_content_version` cookie)
 * whenever the server's pushed content changes. When nothing is cached yet, or
 * the current version has moved past the last synced version, the cached
 * sections are stale.
 */
export function needsHydration(
    sections: SectionMap | null | undefined,
    syncedVersion: string,
    currentVersion: string,
    sessionNames: string[] = [],
): boolean {
    if (currentVersion === "") {
        return false;
    }
    const [shared] = partitionSections(sections, sessionNames);
    if (Object.keys(shared).length === 0) {
        return true;
    }
    return currentVersion !== syncedVersion;
}

/**
 * True when the session marker cookie is gone. Magento's login/logout controllers
 * delete it server-side, so its absence means cached sections are stale (the
 * version cookie doesn't move on logout). False when no marker is configured.
 */
export function sessionInvalidated(
    cookieString: string | null | undefined,
    sessionCookieName: string,
): boolean {
    if (!sessionCookieName) {
        return false;
    }
    return readCookie(cookieString, sessionCookieName) === "";
}

/**
 * The expirable sections that have aged out and must be re-fetched, mirroring the
 * lifetime branch of Magento's native `getExpiredSectionNames`: a section listed
 * in `expirableNames` expires once `data_id + lifetimeSeconds <= now`.
 *
 * This is the backstop the version cookie cannot provide: `private_content_version`
 * only moves on POST, so a section whose server data changed through a non-POST
 * path the browser took — most commonly the PHP session/quote expiring while
 * localStorage lives on — is otherwise never re-fetched, leaving a stale snapshot
 * (e.g. a cart badge that outlives its quote). Absent sections are skipped here,
 * exactly like native (they reload via the version/empty-cache path instead).
 */
export function expiredSectionNames(
    sections: SectionMap | null | undefined,
    lifetimeSeconds: number,
    expirableNames: string[],
    nowSeconds: number,
): string[] {
    if (!Array.isArray(expirableNames) || expirableNames.length === 0) {
        return [];
    }
    const map = sections && typeof sections === "object" ? sections : {};
    const expired: string[] = [];
    for (const name of expirableNames) {
        const section = map[name];
        if (
            section &&
            typeof section === "object" &&
            isSectionStale(section, lifetimeSeconds, nowSeconds)
        ) {
            expired.push(name);
        }
    }
    return expired;
}

/**
 * Read the runtime section config a binding's host page publishes (lifetime +
 * which sections expire by lifetime). Kept pure — the binding passes the scope
 * (e.g. `window`) — so it is testable without a DOM, like `readI18nConfig`.
 */
export function readSectionRuntimeConfig(
    scope: SectionRuntimeScope | undefined = typeof window !== "undefined" ? window : undefined,
): SectionRuntimeConfig {
    const config = readPageConfig(PageConfig.Sections, scope) as
        SectionRuntimeGlobal | null | undefined;
    const required = stringList(config && config.required);
    return {
        lifetimeSeconds: positiveSeconds(config && config.lifetime),
        expirableSections: stringList(config && config.expirable),
        sessionLifetimeSeconds: positiveSeconds(config && config.sessionLifetime),
        sessionSections: stringList(config && config.sessionOnly),
        ...(required.length > 0 ? { requiredSections: required } : {}),
    };
}

function positiveSeconds(value: unknown): number {
    const seconds = Number(value);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((name): name is string => typeof name === "string")
        : [];
}

/**
 * Claim the response a page put in flight for these sections before the ESM
 * runtime existed, so a page whose content IS the private section (checkout)
 * does not wait for the island graph to load, mount and only then start asking.
 * Returns null when nothing matches, which leaves the caller on its normal
 * network path. Consumed once: a response body cannot be read twice.
 */
export function takeSectionPrefetch(
    sectionNames: string[],
    scope: SectionPrefetchScope | undefined = typeof window !== "undefined" ? window : undefined,
): Promise<unknown> | null {
    const pending = scope && scope.__MAGE_OBSIDIAN_SECTION_PREFETCH__;
    if (!pending || !(pending.data instanceof Promise) || !Array.isArray(pending.sections)) {
        return null;
    }

    const wanted = [...sectionNames].sort();
    const offered = pending.sections
        .filter((name): name is string => typeof name === "string")
        .sort();
    if (wanted.length === 0 || wanted.length !== offered.length) {
        return null;
    }
    if (wanted.some((name, index) => name !== offered[index])) {
        return null;
    }

    delete scope.__MAGE_OBSIDIAN_SECTION_PREFETCH__;

    return pending.data;
}

export interface SectionStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface SectionStorageKeys {
    sections: string;
    version: string;
    website: string;
    session?: string;
    expires?: string;
    sectionVersions?: string;
}

export type SectionVersionMap = Record<string, string>;

export interface SectionSessionPolicy {
    cookies: string | null | undefined;
    sessionCookie: string;
    versionCookie: string;
    lifetimeSeconds: number;
    nowSeconds: number;
}

export interface TransientSections {
    storage: SectionStorage;
    names: string[];
}

export interface SectionScopeSource {
    websiteId?: number | null;
    storeId?: number | null;
    currency?: string | null;
}

export type SectionScope = string | number | null | undefined;

export function sectionScope(source: SectionScopeSource | null | undefined): string | null {
    if (!source || source.websiteId === null || source.websiteId === undefined) {
        return null;
    }
    if (!source.storeId && !source.currency) {
        return String(source.websiteId);
    }
    return `${source.websiteId}|${source.storeId ?? ""}|${source.currency ?? ""}`;
}

function clearTransientStorage(
    keys: SectionStorageKeys,
    transient?: TransientSections | null,
): void {
    if (!transient) {
        return;
    }
    for (const key of [keys.sections, keys.version, keys.session, keys.sectionVersions]) {
        if (key) {
            transient.storage.removeItem(key);
        }
    }
}

function isTransientStorageDesynced(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    transient: TransientSections,
    currentVersion?: string,
): boolean {
    const rawSections = transient.storage.getItem(keys.sections);
    if (rawSections === null) {
        return false;
    }
    const parsed = parseSectionStorage(rawSections);
    if (Object.keys(parsed).length === 0) {
        return false;
    }
    if (keys.session) {
        const sharedMarker = storage.getItem(keys.session) ?? "";
        const tabMarker = transient.storage.getItem(keys.session) ?? "";
        if (
            (sharedMarker !== "" && tabMarker !== sharedMarker) ||
            (sharedMarker === "" && tabMarker !== "")
        ) {
            return true;
        }
    }
    if (keys.version) {
        const sharedVersion = storage.getItem(keys.version) ?? "";
        const tabVersion = transient.storage.getItem(keys.version) ?? "";
        if (sharedVersion !== "" && tabVersion !== sharedVersion) {
            return true;
        }
        if (
            currentVersion !== undefined &&
            currentVersion !== "" &&
            tabVersion !== "" &&
            tabVersion !== currentVersion
        ) {
            return true;
        }
    }
    return false;
}

function parseVersionMap(raw: string | null | undefined): SectionVersionMap {
    if (typeof raw !== "string" || raw === "") {
        return {};
    }
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return {};
        }
        const out: SectionVersionMap = {};
        for (const [key, value] of Object.entries(parsed)) {
            if (typeof value === "string") {
                out[key] = value;
            }
        }
        return out;
    } catch {
        return {};
    }
}

function partitionVersions(
    versions: SectionVersionMap | null | undefined,
    names: string[],
): [SectionVersionMap, SectionVersionMap] {
    const shared: SectionVersionMap = {};
    const sessionOnly: SectionVersionMap = {};
    for (const [name, ver] of Object.entries(versions ?? {})) {
        if (typeof ver === "string") {
            (names.includes(name) ? sessionOnly : shared)[name] = ver;
        }
    }
    return [shared, sessionOnly];
}

export function readSectionVersions(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    sections: SectionMap,
    transient?: TransientSections | null,
): SectionVersionMap {
    const sharedFallback = storage.getItem(keys.version) ?? "";
    const storedShared = keys.sectionVersions
        ? parseVersionMap(storage.getItem(keys.sectionVersions))
        : {};
    const storedTab =
        transient && keys.sectionVersions
            ? parseVersionMap(transient.storage.getItem(keys.sectionVersions))
            : {};
    const tabFallback = transient ? (transient.storage.getItem(keys.version) ?? "") : "";
    const tabNames = transient?.names ?? [];

    const out: SectionVersionMap = {};
    for (const name of Object.keys(sections)) {
        if (tabNames.includes(name)) {
            if (Object.prototype.hasOwnProperty.call(storedTab, name)) {
                out[name] = storedTab[name];
            } else if (tabFallback !== "") {
                out[name] = tabFallback;
            }
        } else if (Object.prototype.hasOwnProperty.call(storedShared, name)) {
            out[name] = storedShared[name];
        } else if (sharedFallback !== "") {
            out[name] = sharedFallback;
        }
    }
    return out;
}

export function isSectionVersionStale(
    sections: SectionMap | null | undefined,
    sectionVersions: SectionVersionMap,
    name: string,
    currentVersion: string,
): boolean {
    if (!selectSection(sections, name)) {
        return true;
    }
    if (currentVersion === "") {
        return false;
    }
    return sectionVersions[name] !== currentVersion;
}

export function readScopedSections(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    currentWebsiteId: SectionScope,
    transient?: TransientSections | null,
    currentVersion?: string,
): SectionMap {
    const stored = storage.getItem(keys.website);
    const known = currentWebsiteId !== null && currentWebsiteId !== undefined;
    const unstamped = stored === null || stored === "";
    const cached = storage.getItem(keys.sections) !== null;
    if (known && ((!unstamped && stored !== String(currentWebsiteId)) || (unstamped && cached))) {
        clearSectionStorage(storage, keys, transient);
        return {};
    }
    const persistent = parseSectionStorage(storage.getItem(keys.sections));
    if (!transient) {
        return persistent;
    }
    const [shared] = partitionSections(persistent, transient.names);
    if (isTransientStorageDesynced(storage, keys, transient, currentVersion)) {
        clearTransientStorage(keys, transient);
        return { ...shared };
    }
    const [, sessionOnly] = partitionSections(
        parseSectionStorage(transient.storage.getItem(keys.sections)),
        transient.names,
    );
    return { ...shared, ...sessionOnly };
}

export function writeScopedSections(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    sections: SectionMap,
    currentWebsiteId: SectionScope,
    syncedVersion?: string,
    transient?: TransientSections | null,
    sectionVersions?: SectionVersionMap,
    currentVersion?: string,
): void {
    const [shared, sessionOnly] = transient
        ? partitionSections(sections, transient.names)
        : [sections, {}];
    storage.setItem(keys.sections, JSON.stringify(shared));
    const [sharedVersions, tabVersions] = partitionVersions(
        sectionVersions,
        transient?.names ?? [],
    );
    if (keys.sectionVersions && sectionVersions) {
        storage.setItem(keys.sectionVersions, JSON.stringify(sharedVersions));
    }
    if (transient) {
        transient.storage.setItem(keys.sections, JSON.stringify(sessionOnly));
        if (Object.keys(sessionOnly).length > 0) {
            if (keys.session) {
                const marker = storage.getItem(keys.session) ?? "";
                if (marker !== "") {
                    transient.storage.setItem(keys.session, marker);
                }
            }
            const tabStamp = syncedVersion ?? currentVersion;
            if (tabStamp !== undefined) {
                transient.storage.setItem(keys.version, tabStamp);
            }
            if (keys.sectionVersions && sectionVersions) {
                transient.storage.setItem(keys.sectionVersions, JSON.stringify(tabVersions));
            }
        } else {
            for (const key of [keys.version, keys.session, keys.sectionVersions]) {
                if (key) {
                    transient.storage.removeItem(key);
                }
            }
        }
    }
    if (syncedVersion !== undefined) {
        storage.setItem(keys.version, syncedVersion);
    }
    if (currentWebsiteId !== null && currentWebsiteId !== undefined) {
        storage.setItem(keys.website, String(currentWebsiteId));
    }
}

export function partitionSections(
    sections: SectionMap | null | undefined,
    names: string[],
): [SectionMap, SectionMap] {
    const shared: SectionMap = {};
    const sessionOnly: SectionMap = {};
    for (const [name, value] of Object.entries(pickObjectEntries(sections))) {
        (names.includes(name) ? sessionOnly : shared)[name] = value;
    }
    return [shared, sessionOnly];
}

export function clearSectionStorage(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    transient?: TransientSections | null,
): void {
    for (const key of [
        keys.sections,
        keys.version,
        keys.website,
        keys.session,
        keys.expires,
        keys.sectionVersions,
    ]) {
        if (key) {
            storage.removeItem(key);
        }
    }
    clearTransientStorage(keys, transient);
}

export function sectionSessionEnded(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    policy: SectionSessionPolicy,
): boolean {
    const syncedVersion = storage.getItem(keys.version) ?? "";
    if (
        policy.versionCookie &&
        syncedVersion !== "" &&
        readCookie(policy.cookies, policy.versionCookie) === ""
    ) {
        return true;
    }
    if (policy.sessionCookie && keys.session) {
        const marker = storage.getItem(keys.session) ?? "";
        if (marker === "" || readCookie(policy.cookies, policy.sessionCookie) !== marker) {
            return true;
        }
    }
    if (policy.lifetimeSeconds > 0 && keys.expires) {
        const deadline = Number(storage.getItem(keys.expires) ?? "");
        if (!Number.isFinite(deadline) || deadline <= policy.nowSeconds) {
            return true;
        }
    }
    return false;
}

export function stampSectionSession(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    marker: string,
): void {
    if (keys.session) {
        storage.setItem(keys.session, marker);
    }
}

export function extendSectionSession(
    storage: SectionStorage,
    keys: SectionStorageKeys,
    lifetimeSeconds: number,
    nowSeconds: number,
): void {
    if (!keys.expires) {
        return;
    }
    if (Number.isFinite(lifetimeSeconds) && lifetimeSeconds > 0) {
        storage.setItem(keys.expires, String(nowSeconds + lifetimeSeconds));
        return;
    }
    storage.removeItem(keys.expires);
}

export function createSessionMarker(
    source: Pick<Crypto, "getRandomValues"> | undefined = globalThis.crypto,
): string {
    const bytes = new Uint8Array(16);
    if (source && typeof source.getRandomValues === "function") {
        source.getRandomValues(bytes);
    } else {
        for (let index = 0; index < bytes.length; index++) {
            bytes[index] = Math.floor(Math.random() * 256);
        }
    }
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function pickObjectEntries(value: unknown): SectionMap {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return {};
    }

    const result: SectionMap = {};
    for (const [key, entry] of Object.entries(value)) {
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
            result[key] = entry as SectionData;
        }
    }
    return result;
}
