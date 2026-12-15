// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";
import {
    interpolate,
    translatePhrase,
    readI18nConfig,
    loadDictionary,
    loadDictionaryChain,
    i18n,
    _resetDictionaryCache,
    _resetI18nFacade,
} from "../../runtime/i18nCore.ts";

describe("interpolate", () => {
    it("returns the text unchanged when there are no args", () => {
        expect(interpolate("Hello world")).toBe("Hello world");
    });

    it("substitutes positional placeholders", () => {
        expect(interpolate("Remove %1 from %2", ["shoes", "cart"])).toBe("Remove shoes from cart");
    });

    it("repeats a placeholder used more than once", () => {
        expect(interpolate("%1 = %1", ["x"])).toBe("x = x");
    });

    it("leaves out-of-range placeholders untouched", () => {
        expect(interpolate("a %1 b %2", ["only"])).toBe("a only b %2");
    });

    it("coerces non-string args", () => {
        expect(interpolate("count: %1", [3])).toBe("count: 3");
    });

    it("passes non-string input through", () => {
        expect(interpolate(undefined, ["x"])).toBeUndefined();
    });
});

describe("translatePhrase", () => {
    const dict = { "Hello world": "Hola mundo", "Remove %1": "Quitar %1" };

    it("returns the translation when present", () => {
        expect(translatePhrase(dict, "Hello world")).toBe("Hola mundo");
    });

    it("falls back to the original phrase when missing", () => {
        expect(translatePhrase(dict, "Unknown phrase")).toBe("Unknown phrase");
    });

    it("interpolates placeholders into the translation", () => {
        expect(translatePhrase(dict, "Remove %1", ["boots"])).toBe("Quitar boots");
    });

    it("interpolates placeholders into the fallback phrase", () => {
        expect(translatePhrase(dict, "Add %1", ["boots"])).toBe("Add boots");
    });

    it("tolerates a null or non-object dictionary", () => {
        expect(translatePhrase(null, "x")).toBe("x");
        expect(translatePhrase([], "x")).toBe("x");
    });
});

function pageWithBlock(name, json) {
    return {
        document: {
            querySelector: (selector) =>
                selector.includes(`data-mage-obsidian-config="${name}"`)
                    ? { textContent: json }
                    : null,
            querySelectorAll: () => [],
        },
    };
}

describe("readI18nConfig", () => {
    it("reads the data block the server emitted", () => {
        expect(
            readI18nConfig(pageWithBlock("i18n", '{"locale":"es_ES","dictionaryUrl":"/d.json"}')),
        ).toEqual({
            locale: "es_ES",
            dictionaryUrl: "/d.json",
        });
    });

    it("returns defaults when the global is absent", () => {
        expect(readI18nConfig({})).toEqual({ locale: "en_US", dictionaryUrl: null });
    });

    it("reads locale and dictionaryUrl from the scope", () => {
        const scope = { __MAGE_OBSIDIAN_I18N__: { locale: "es_ES", dictionaryUrl: "/d.json" } };
        expect(readI18nConfig(scope)).toEqual({ locale: "es_ES", dictionaryUrl: "/d.json" });
    });
});

describe("loadDictionary", () => {
    beforeEach(() => _resetDictionaryCache());

    it("resolves to {} for a falsy url without calling fetch", async () => {
        const fetchImpl = vi.fn();
        await expect(loadDictionary(null, fetchImpl)).resolves.toEqual({});
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("fetches and parses the dictionary once, caching by url", async () => {
        const fetchImpl = vi
            .fn()
            .mockResolvedValue({ ok: true, json: () => Promise.resolve({ a: "b" }) });
        const first = await loadDictionary("/d.json", fetchImpl);
        const second = await loadDictionary("/d.json", fetchImpl);
        expect(first).toEqual({ a: "b" });
        expect(second).toEqual({ a: "b" });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("normalizes an empty array (Magento empty dictionary) to {}", async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve([]) });
        await expect(loadDictionary("/empty.json", fetchImpl)).resolves.toEqual({});
    });

    it("degrades to {} on a non-ok response", async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ ok: false });
        await expect(loadDictionary("/missing.json", fetchImpl)).resolves.toEqual({});
    });

    it("degrades to {} when fetch rejects", async () => {
        const fetchImpl = vi.fn().mockRejectedValue(new Error("network"));
        await expect(loadDictionary("/boom.json", fetchImpl)).resolves.toEqual({});
    });
});

describe("i18n facade", () => {
    const dict = { "Added to cart": "Producto agregado", "Remove %1": "Quitar %1" };
    let originalWindow;
    let originalFetch;

    beforeEach(() => {
        _resetDictionaryCache();
        _resetI18nFacade();
        originalWindow = globalThis.window;
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.window = originalWindow;
        globalThis.fetch = originalFetch;
    });

    it("exposes $t as a method so the call token survives minification", () => {
        expect(typeof i18n.$t).toBe("function");
    });

    it("passes the phrase through before the dictionary resolves", () => {
        globalThis.window = {
            __MAGE_OBSIDIAN_I18N__: { locale: "es_ES", dictionaryUrl: "/d.json" },
        };
        globalThis.fetch = vi
            .fn()
            .mockResolvedValue({ ok: true, json: () => Promise.resolve(dict) });
        expect(i18n.$t("Added to cart")).toBe("Added to cart");
    });

    it("translates and interpolates once the dictionary loads, fetching once", async () => {
        globalThis.window = {
            __MAGE_OBSIDIAN_I18N__: { locale: "es_ES", dictionaryUrl: "/d.json" },
        };
        const fetchImpl = vi
            .fn()
            .mockResolvedValue({ ok: true, json: () => Promise.resolve(dict) });
        globalThis.fetch = fetchImpl;

        i18n.$t("Added to cart"); // first call kicks the one-shot load
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(i18n.$t("Added to cart")).toBe("Producto agregado");
        expect(i18n.$t("Remove %1", "boots")).toBe("Quitar boots");
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("degrades to passthrough when no config is published", () => {
        globalThis.window = {};
        expect(i18n.$t("Added to cart")).toBe("Added to cart");
        expect(i18n.ready).toBe(true);
    });

    it("resolves regional fallback dictionaries while preferring primary locale entries and flipping i18n.ready", async () => {
        globalThis.window = {
            __MAGE_OBSIDIAN_I18N__: {
                locale: "es_CL",
                dictionaryUrl: "/es_CL/js-translation.json",
                fallbackLocales: ["es_ES"],
                fallbackDictionaryUrls: ["/es_ES/js-translation.json"],
            },
        };
        globalThis.fetch = vi.fn(async (url) => {
            if (url === "/es_ES/js-translation.json") {
                return {
                    ok: true,
                    json: async () => ({
                        "Add to Cart": "Añadir al carrito",
                        "Order Summary": "Resumen del pedido",
                    }),
                };
            }
            if (url === "/es_CL/js-translation.json") {
                return {
                    ok: true,
                    json: async () => ({
                        "Add to Cart": "Agregar al carro",
                    }),
                };
            }
            return { ok: false };
        });

        expect(i18n.ready).toBe(false);
        await i18n.whenReady();

        expect(i18n.ready).toBe(true);
        expect(i18n.$t("Add to Cart")).toBe("Agregar al carro");
        expect(i18n.$t("Order Summary")).toBe("Resumen del pedido");
    });

    it("merges multi-level fallback chains via loadDictionaryChain", async () => {
        const fetchImpl = vi.fn(async (url) => {
            const payloads = {
                "/es_CL.json": { Cart: "Carro" },
                "/es_419.json": { Cart: "Carrito LATAM", Checkout: "Pagar" },
                "/es_ES.json": { Checkout: "Finalizar compra", Total: "Total general" },
            };
            return { ok: true, json: async () => payloads[url] ?? {} };
        });

        await expect(
            loadDictionaryChain("/es_CL.json", ["/es_419.json", "/es_ES.json"], fetchImpl),
        ).resolves.toEqual({
            Cart: "Carro",
            Checkout: "Pagar",
            Total: "Total general",
        });
    });
});
