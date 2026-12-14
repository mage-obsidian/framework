// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { siteConfig } from "../../runtime/cookies.ts";
import {
    SITE_CONFIG_ELEMENT_ID,
    parseStoreConfig,
    readStoreConfig,
    resetStore,
    store,
    type StoreConfig,
} from "../../runtime/store.ts";

const v2Payload = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    version: 2,
    cookie: {
        domain: ".shop.test",
        path: "/",
        lifetime: 3600,
        secure: true,
        sameSite: "lax",
    },
    websiteId: 1,
    storeId: 2,
    storeCode: "es",
    baseUrl: "https://shop.test/es/",
    locale: "es_ES",
    currency: {
        code: "EUR",
        precision: 2,
        decimalSymbol: ",",
        groupSymbol: ".",
        groupLength: 3,
        pattern: "%s €",
    },
    noCookiesUrl: "https://shop.test/es/cookie/index/noCookies/",
    ...overrides,
});

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

const restoreGlobals = (): void => {
    if (originalDocument) {
        Object.defineProperty(globalThis, "document", originalDocument);
    } else {
        delete (globalThis as Record<string, unknown>).document;
    }
    if (originalWindow) {
        Object.defineProperty(globalThis, "window", originalWindow);
    } else {
        delete (globalThis as Record<string, unknown>).window;
    }
};

afterEach(() => {
    resetStore();
    restoreGlobals();
});

describe("parseStoreConfig", () => {
    it("decodes a full SiteConfig v2 payload including European currency format", () => {
        const parsed = parseStoreConfig(JSON.stringify(v2Payload()));

        expect(parsed).toEqual({
            version: 2,
            cookie: {
                domain: ".shop.test",
                path: "/",
                lifetime: 3600,
                secure: true,
                sameSite: "lax",
            },
            websiteId: 1,
            storeId: 2,
            storeCode: "es",
            baseUrl: "https://shop.test/es/",
            locale: "es_ES",
            currency: {
                code: "EUR",
                precision: 2,
                decimalSymbol: ",",
                groupSymbol: ".",
                groupLength: 3,
                pattern: "%s €",
            },
            noCookiesUrl: "https://shop.test/es/cookie/index/noCookies/",
        } satisfies StoreConfig);
    });

    it("preserves zero-precision currencies such as JPY or CLP in v2", () => {
        const parsed = parseStoreConfig(
            JSON.stringify(
                v2Payload({
                    locale: "ja_JP",
                    currency: {
                        code: "JPY",
                        precision: 0,
                        decimalSymbol: ".",
                        groupSymbol: ",",
                        groupLength: 3,
                        pattern: "¥%s",
                    },
                }),
            ),
        );

        expect(parsed?.currency).toEqual({
            code: "JPY",
            precision: 0,
            decimalSymbol: ".",
            groupSymbol: ",",
            groupLength: 3,
            pattern: "¥%s",
        });
    });

    it("normalizes backward-compatible SiteConfig v1 payloads", () => {
        const v1 = {
            version: 1,
            cookie: {
                domain: ".shop.test",
                path: "/store",
                lifetime: 7200,
                secure: true,
                sameSite: "strict",
            },
            websiteId: 3,
            storeId: 4,
            currency: "USD",
            noCookiesUrl: "https://shop.test/cookie/index/noCookies/",
        };

        expect(parseStoreConfig(JSON.stringify(v1))).toEqual({
            version: 1,
            cookie: {
                domain: ".shop.test",
                path: "/store",
                lifetime: 7200,
                secure: true,
                sameSite: "strict",
            },
            websiteId: 3,
            storeId: 4,
            storeCode: "",
            baseUrl: "",
            locale: "",
            currency: {
                code: "USD",
                precision: 2,
                decimalSymbol: ".",
                groupSymbol: ",",
                groupLength: 3,
                pattern: "%s",
            },
            noCookiesUrl: "https://shop.test/cookie/index/noCookies/",
        });
    });

    it("normalizes partial v1 payloads without optional storeId or currency", () => {
        const partialV1 = {
            version: 1,
            cookie: { domain: ".shop.test" },
            websiteId: 2,
        };

        expect(parseStoreConfig(JSON.stringify(partialV1))).toEqual({
            version: 1,
            cookie: {
                domain: ".shop.test",
                path: "/",
                lifetime: 0,
                secure: false,
                sameSite: "lax",
            },
            websiteId: 2,
            storeId: 0,
            storeCode: "",
            baseUrl: "",
            locale: "",
            currency: {
                code: "",
                precision: 2,
                decimalSymbol: ".",
                groupSymbol: ",",
                groupLength: 3,
                pattern: "%s",
            },
            noCookiesUrl: "",
        });
    });

    it("strips undeclared keys at root, cookie, and currency levels in both v2 and v1", () => {
        const v2WithExtras = parseStoreConfig(
            JSON.stringify({
                ...v2Payload({
                    cookie: {
                        domain: ".shop.test",
                        path: "/",
                        lifetime: 3600,
                        secure: true,
                        sameSite: "lax",
                        httpOnly: true,
                    },
                    currency: {
                        code: "USD",
                        precision: 2,
                        decimalSymbol: ".",
                        groupSymbol: ",",
                        groupLength: 3,
                        pattern: "$%s",
                        requiredPrecision: 2,
                        integerRequired: false,
                    },
                }),
                extraTopLevel: "dropped",
                __proto__: { polluted: true },
            }),
        );

        expect(v2WithExtras).not.toBeNull();
        expect(Object.keys(v2WithExtras ?? {}).sort()).toEqual([
            "baseUrl",
            "cookie",
            "currency",
            "locale",
            "noCookiesUrl",
            "storeCode",
            "storeId",
            "version",
            "websiteId",
        ]);
        expect(Object.keys(v2WithExtras?.cookie ?? {}).sort()).toEqual([
            "domain",
            "lifetime",
            "path",
            "sameSite",
            "secure",
        ]);
        expect(Object.keys(v2WithExtras?.currency ?? {}).sort()).toEqual([
            "code",
            "decimalSymbol",
            "groupLength",
            "groupSymbol",
            "pattern",
            "precision",
        ]);
        expect((v2WithExtras as unknown as Record<string, unknown>).polluted).toBeUndefined();

        const v1WithExtras = parseStoreConfig(
            JSON.stringify({
                version: 1,
                cookie: { domain: "", extraCookieKey: "x" },
                websiteId: 1,
                currency: "EUR",
                noCookiesUrl: "",
                injected: { url: "https://evil.test" },
            }),
        );

        expect(v1WithExtras).not.toBeNull();
        expect((v1WithExtras as unknown as Record<string, unknown>).injected).toBeUndefined();
        expect(
            (v1WithExtras?.cookie as unknown as Record<string, unknown> | undefined)
                ?.extraCookieKey,
        ).toBeUndefined();
    });

    it("returns null without throwing on invalid JSON, unsupported versions, or missing required objects", () => {
        const invalidPayloads: Array<string | null | undefined> = [
            null,
            undefined,
            "",
            "{invalid json",
            "null",
            "[]",
            "42",
            '"text"',
            JSON.stringify({ version: 3, cookie: {}, websiteId: 1 }),
            JSON.stringify({ version: 2, websiteId: 1 }),
            JSON.stringify({ version: 2, cookie: {}, websiteId: 1 }),
            JSON.stringify({ version: 2, cookie: {}, currency: "USD", websiteId: 1 }),
            JSON.stringify({ version: 1, websiteId: 1 }),
        ];

        for (const payload of invalidPayloads) {
            expect(() => parseStoreConfig(payload)).not.toThrow();
            expect(parseStoreConfig(payload)).toBeNull();
        }
    });
});

describe("store and resetStore", () => {
    it("memoizes the DOM read until resetStore is called and shares state with siteConfig", () => {
        let currentJson = JSON.stringify(v2Payload({ storeCode: "en", locale: "en_US" }));
        let reads = 0;

        Object.defineProperty(globalThis, "document", {
            configurable: true,
            value: {
                getElementById(id: string) {
                    if (id !== SITE_CONFIG_ELEMENT_ID) {
                        return null;
                    }
                    reads += 1;
                    return { textContent: currentJson };
                },
            },
        });

        expect(store()?.storeCode).toBe("en");
        expect(store()?.locale).toBe("en_US");
        expect(siteConfig()?.currency).toBe("EUR");
        expect(reads).toBe(1);

        currentJson = JSON.stringify(
            v2Payload({
                storeCode: "fr",
                locale: "fr_FR",
                currency: {
                    code: "CHF",
                    precision: 2,
                    decimalSymbol: ".",
                    groupSymbol: "'",
                    groupLength: 3,
                    pattern: "CHF %s",
                },
            }),
        );

        expect(store()?.storeCode).toBe("en");
        expect(reads).toBe(1);

        resetStore();

        expect(store()?.storeCode).toBe("fr");
        expect(store()?.locale).toBe("fr_FR");
        expect(siteConfig()?.currency).toBe("CHF");
        expect(reads).toBe(2);
    });

    it("returns null when document is absent or element is missing", () => {
        expect(readStoreConfig(undefined)).toBeNull();
        expect(readStoreConfig({ getElementById: () => null })).toBeNull();

        delete (globalThis as Record<string, unknown>).document;
        expect(store()).toBeNull();
    });

    it("performs zero reads and zero writes on window.*", () => {
        let windowTouched = false;
        const trap = (): never => {
            windowTouched = true;
            throw new Error("window was accessed");
        };

        const forbiddenWindow = new Proxy(
            {},
            {
                get: trap,
                set: trap,
                has: trap,
                defineProperty: trap,
                deleteProperty: trap,
                getOwnPropertyDescriptor: trap,
                ownKeys: trap,
            },
        );

        Object.defineProperty(globalThis, "window", {
            configurable: true,
            value: forbiddenWindow,
        });
        Object.defineProperty(globalThis, "document", {
            configurable: true,
            value: {
                getElementById: (id: string) =>
                    id === SITE_CONFIG_ELEMENT_ID
                        ? { textContent: JSON.stringify(v2Payload()) }
                        : null,
            },
        });

        const resolved = store();
        expect(resolved?.version).toBe(2);
        expect(resolved?.currency.code).toBe("EUR");
        resetStore();
        expect(store()?.storeCode).toBe("es");
        expect(windowTouched).toBe(false);
    });
});
