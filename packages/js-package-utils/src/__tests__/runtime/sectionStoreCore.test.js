// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import {
    parseSectionStorage,
    selectSection,
    mergeSections,
    patchSection,
    isSectionStale,
    buildSectionLoadUrl,
    readCookie,
    needsHydration,
    sessionInvalidated,
    expiredSectionNames,
    readSectionRuntimeConfig,
    takeSectionPrefetch,
    readScopedSections,
    sectionScope,
    writeScopedSections,
    sectionSessionEnded,
    stampSectionSession,
    extendSectionSession,
    clearSectionStorage,
    partitionSections,
    createSessionMarker,
    registerRequestDecorator,
    clearRequestDecorators,
    applyRequestDecorators,
    readSectionVersions,
    isSectionVersionStale,
} from "../../runtime/sectionStoreCore.ts";

describe("parseSectionStorage", () => {
    it("parses sections keyed by name", () => {
        const raw = JSON.stringify({
            cart: { summary_count: 2, data_id: 100 },
            customer: { firstname: "Ada" },
        });
        expect(parseSectionStorage(raw)).toEqual({
            cart: { summary_count: 2, data_id: 100 },
            customer: { firstname: "Ada" },
        });
    });

    it("returns {} for null, empty or non-string input", () => {
        expect(parseSectionStorage(null)).toEqual({});
        expect(parseSectionStorage("")).toEqual({});
        expect(parseSectionStorage(undefined)).toEqual({});
    });

    it("returns {} for malformed JSON", () => {
        expect(parseSectionStorage("{not json")).toEqual({});
    });

    it("returns {} when the payload is not a plain object", () => {
        expect(parseSectionStorage(JSON.stringify([1, 2]))).toEqual({});
        expect(parseSectionStorage(JSON.stringify("x"))).toEqual({});
    });

    it("drops non-object section values", () => {
        const raw = JSON.stringify({ cart: { ok: 1 }, junk: 5, list: [1] });
        expect(parseSectionStorage(raw)).toEqual({ cart: { ok: 1 } });
    });
});

describe("selectSection", () => {
    const sections = { cart: { summary_count: 3 } };

    it("returns the section when present", () => {
        expect(selectSection(sections, "cart")).toEqual({ summary_count: 3 });
    });

    it("returns null when absent", () => {
        expect(selectSection(sections, "wishlist")).toBeNull();
    });

    it("returns null for a null/invalid map", () => {
        expect(selectSection(null, "cart")).toBeNull();
    });
});

describe("mergeSections", () => {
    it("overlays incoming sections onto the current map", () => {
        const current = { cart: { summary_count: 1 }, customer: { firstname: "Ada" } };
        const incoming = { cart: { summary_count: 4 } };
        expect(mergeSections(current, incoming)).toEqual({
            cart: { summary_count: 4 },
            customer: { firstname: "Ada" },
        });
    });

    it("ignores non-object incoming values and tolerates nulls", () => {
        expect(mergeSections({ cart: { x: 1 } }, null)).toEqual({ cart: { x: 1 } });
        expect(mergeSections(null, { cart: { x: 1 } })).toEqual({ cart: { x: 1 } });
        expect(mergeSections({ a: { x: 1 } }, { b: 5 })).toEqual({ a: { x: 1 } });
    });
});

describe("isSectionStale", () => {
    it("treats a missing section as stale", () => {
        expect(isSectionStale(null, 60, 1000)).toBe(true);
    });

    it("never expires a section without a positive data_id (client-side section)", () => {
        expect(isSectionStale({ count: 0 }, 60, 1_000_000)).toBe(false);
        expect(isSectionStale({ data_id: 0 }, 60, 1_000_000)).toBe(false);
    });

    it("never expires when lifetime is not positive", () => {
        expect(isSectionStale({ data_id: 100 }, 0, 1_000_000)).toBe(false);
    });

    it("is stale once data_id + lifetime has passed", () => {
        expect(isSectionStale({ data_id: 100 }, 60, 161)).toBe(true);
        expect(isSectionStale({ data_id: 100 }, 60, 159)).toBe(false);
    });
});

describe("buildSectionLoadUrl", () => {
    const ENDPOINT = "customer/section/load/";

    it("joins section names and defaults force flag to false", () => {
        expect(buildSectionLoadUrl(ENDPOINT, ["cart", "customer"])).toBe(
            "/customer/section/load/?sections=cart,customer&force_new_section_timestamp=false",
        );
    });

    it("omits the sections param for an empty list (server returns all; rejects sections=*)", () => {
        expect(buildSectionLoadUrl(ENDPOINT, [])).toBe(
            "/customer/section/load/?force_new_section_timestamp=false",
        );
    });

    it("honors a custom base URL and the force flag", () => {
        expect(
            buildSectionLoadUrl(ENDPOINT, ["cart"], {
                baseUrl: "https://shop.test",
                forceNewTimestamp: true,
            }),
        ).toBe(
            "https://shop.test/customer/section/load/?sections=cart&force_new_section_timestamp=true",
        );
    });

    it("tolerates a leading slash in the endpoint", () => {
        expect(buildSectionLoadUrl("/customer/section/load/", ["cart"])).toBe(
            "/customer/section/load/?sections=cart&force_new_section_timestamp=false",
        );
    });
});

describe("readCookie", () => {
    it("reads a cookie value by name", () => {
        expect(
            readCookie("form_key=abc; private_content_version=v1", "private_content_version"),
        ).toBe("v1");
    });

    it("trims surrounding whitespace and decodes the value", () => {
        expect(readCookie("a=1; b=%20x%20", "b")).toBe(" x ");
    });

    it("hands back the raw value instead of throwing when a cookie holds a malformed escape", () => {
        expect(
            readCookie("private_content_version=v%E0%A4%A; b=2", "private_content_version"),
        ).toBe("v%E0%A4%A");
        expect(
            readCookie("tracker=100%; private_content_version=v1", "private_content_version"),
        ).toBe("v1");
        expect(readCookie("tracker=100%", "tracker")).toBe("100%");
    });

    it("returns empty string when absent or input is missing", () => {
        expect(readCookie("a=1", "missing")).toBe("");
        expect(readCookie("", "a")).toBe("");
        expect(readCookie(null, "a")).toBe("");
    });
});

describe("needsHydration", () => {
    it("hydrates when nothing is cached yet", () => {
        expect(needsHydration({}, "v1", "v1")).toBe(true);
        expect(needsHydration(null, "", "v1")).toBe(true);
    });

    it("hydrates when the version cookie moved past the synced version", () => {
        expect(needsHydration({ cart: {} }, "v1", "v2")).toBe(true);
    });

    it("does not hydrate when the cached version still matches", () => {
        expect(needsHydration({ cart: {} }, "v2", "v2")).toBe(false);
    });

    it("does not hydrate when there is no version cookie to compare", () => {
        expect(needsHydration({ cart: {} }, "v1", "")).toBe(false);
    });

    it("hydrates when only tab-scoped sections survive the shared storage", () => {
        expect(needsHydration({ "obsidian-checkout": {} }, "v2", "v2", ["obsidian-checkout"])).toBe(
            true,
        );
    });

    it("does not hydrate when shared sections sit next to tab-scoped ones", () => {
        expect(
            needsHydration({ cart: {}, "obsidian-checkout": {} }, "v2", "v2", [
                "obsidian-checkout",
            ]),
        ).toBe(false);
    });
});

describe("sessionInvalidated", () => {
    it("invalidates when the marker cookie is gone (login/logout deleted it)", () => {
        expect(sessionInvalidated("private_content_version=v1", "mage-cache-sessid")).toBe(true);
        expect(sessionInvalidated("", "mage-cache-sessid")).toBe(true);
    });

    it("does not invalidate while the marker cookie is present", () => {
        expect(sessionInvalidated("mage-cache-sessid=1; x=2", "mage-cache-sessid")).toBe(false);
    });

    it("is disabled when no marker cookie is configured", () => {
        expect(sessionInvalidated("", "")).toBe(false);
    });
});

describe("expiredSectionNames", () => {
    const now = 1000;

    it("flags a present, expirable section whose data_id + lifetime has passed", () => {
        const sections = { cart: { summary_count: 6, data_id: 900 } };
        expect(expiredSectionNames(sections, 60, ["cart"], now)).toEqual(["cart"]);
    });

    it("does not flag a section still within its lifetime", () => {
        const sections = { cart: { summary_count: 6, data_id: 960 } };
        expect(expiredSectionNames(sections, 60, ["cart"], now)).toEqual([]);
    });

    it("ignores sections absent from storage (mirrors native lifetime branch)", () => {
        expect(expiredSectionNames({ customer: { data_id: 1 } }, 60, ["cart"], now)).toEqual([]);
    });

    it("ignores sections not in the expirable list", () => {
        const sections = { customer: { data_id: 1 } };
        expect(expiredSectionNames(sections, 60, ["cart"], now)).toEqual([]);
    });

    it("returns [] when no lifetime, no expirable names, or no sections", () => {
        const sections = { cart: { data_id: 1 } };
        expect(expiredSectionNames(sections, 0, ["cart"], now)).toEqual([]);
        expect(expiredSectionNames(sections, 60, [], now)).toEqual([]);
        expect(expiredSectionNames(null, 60, ["cart"], now)).toEqual([]);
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

describe("readSectionRuntimeConfig", () => {
    it("reads the data block the server emitted", () => {
        expect(
            readSectionRuntimeConfig(
                pageWithBlock("sections", '{"lifetime":3600,"expirable":["cart"]}'),
            ),
        ).toEqual({
            lifetimeSeconds: 3600,
            expirableSections: ["cart"],
            sessionLifetimeSeconds: 0,
            sessionSections: [],
        });
    });

    it("reads the lifetime (seconds) and expirable names from the scope global", () => {
        const scope = { __MAGE_OBSIDIAN_SECTIONS__: { lifetime: 3600, expirable: ["cart"] } };
        expect(readSectionRuntimeConfig(scope)).toEqual({
            lifetimeSeconds: 3600,
            expirableSections: ["cart"],
            sessionLifetimeSeconds: 0,
            sessionSections: [],
        });
    });

    it("reads the session lifetime and the sections kept to the tab", () => {
        const config = readSectionRuntimeConfig({
            __MAGE_OBSIDIAN_SECTIONS__: {
                sessionLifetime: 3600,
                sessionOnly: ["obsidian-checkout", 4],
            },
        });

        expect(config.sessionLifetimeSeconds).toBe(3600);
        expect(config.sessionSections).toEqual(["obsidian-checkout"]);
    });

    it("falls back to a disabled config (lifetime 0, no sections) when the global is absent", () => {
        const disabled = {
            lifetimeSeconds: 0,
            expirableSections: [],
            sessionLifetimeSeconds: 0,
            sessionSections: [],
        };
        expect(readSectionRuntimeConfig({})).toEqual(disabled);
        expect(readSectionRuntimeConfig(undefined)).toEqual(disabled);
    });

    it("coerces a non-positive or non-numeric lifetime to 0 and keeps only string section names", () => {
        const scope = {
            __MAGE_OBSIDIAN_SECTIONS__: {
                lifetime: "x",
                expirable: ["cart", 5, null],
                sessionLifetime: -5,
                sessionOnly: "obsidian-checkout",
            },
        };
        expect(readSectionRuntimeConfig(scope)).toEqual({
            lifetimeSeconds: 0,
            expirableSections: ["cart"],
            sessionLifetimeSeconds: 0,
            sessionSections: [],
        });
    });
});

describe("patchSection", () => {
    it("overlays fields without dropping the rest of the section", () => {
        const before = { cart: { summary_count: 2, subtotal: "$24.00" } };

        const after = patchSection(before, "cart", { summary_count: 3 });

        expect(after.cart).toEqual({ summary_count: 3, subtotal: "$24.00" });
    });

    it("replaces the section object so an earlier copy is a valid rollback point", () => {
        const before = { cart: { summary_count: 2 } };
        const rollback = { ...before };

        const after = patchSection(before, "cart", { summary_count: 9 });

        expect(after).not.toBe(before);
        expect(after.cart).not.toBe(before.cart);
        expect(rollback.cart.summary_count).toBe(2);
    });

    it("creates a section that was not there yet", () => {
        expect(patchSection({}, "cart", { summary_count: 1 })).toEqual({
            cart: { summary_count: 1 },
        });
    });

    it("leaves the other sections alone", () => {
        const before = { cart: { summary_count: 1 }, customer: { firstname: "Ada" } };

        expect(patchSection(before, "cart", { summary_count: 2 }).customer).toEqual({
            firstname: "Ada",
        });
    });

    it("tolerates a missing map and an empty name", () => {
        expect(patchSection(null, "cart", { a: 1 })).toEqual({ cart: { a: 1 } });
        expect(patchSection({ cart: { a: 1 } }, "", { b: 2 })).toEqual({ cart: { a: 1 } });
    });
});

describe("mergeSections as a scoped rollback", () => {
    // A rollback owns the sections it captured and nothing else: put one back and
    // whatever moved in the meantime has to survive.
    it("puts back only the captured section", () => {
        const rollback = { cart: { summary_count: 1 } };
        const moved = { cart: { summary_count: 9 }, customer: { firstname: "Grace" } };

        expect(mergeSections(moved, rollback)).toEqual({
            cart: { summary_count: 1 },
            customer: { firstname: "Grace" },
        });
    });

    it("adds back a section that was dropped while the mutation was in flight", () => {
        expect(
            mergeSections({ customer: { firstname: "Ada" } }, { cart: { summary_count: 2 } }),
        ).toEqual({
            customer: { firstname: "Ada" },
            cart: { summary_count: 2 },
        });
    });
});

describe("takeSectionPrefetch", () => {
    const prefetched = (sections) => ({
        __MAGE_OBSIDIAN_SECTION_PREFETCH__: {
            sections,
            data: Promise.resolve({ "obsidian-checkout": { quote: {} } }),
        },
    });

    it("hands over the in-flight response when the requested names match", async () => {
        const scope = prefetched(["obsidian-checkout"]);

        await expect(takeSectionPrefetch(["obsidian-checkout"], scope)).resolves.toEqual({
            "obsidian-checkout": { quote: {} },
        });
    });

    it("is consumed once so a later reload goes to the network", () => {
        const scope = prefetched(["obsidian-checkout"]);

        expect(takeSectionPrefetch(["obsidian-checkout"], scope)).not.toBeNull();
        expect(takeSectionPrefetch(["obsidian-checkout"], scope)).toBeNull();
    });

    it("ignores a prefetch for a different set of sections", () => {
        const scope = prefetched(["obsidian-checkout"]);

        expect(takeSectionPrefetch(["cart"], scope)).toBeNull();
        expect(takeSectionPrefetch(["obsidian-checkout", "cart"], scope)).toBeNull();
        expect(takeSectionPrefetch([], scope)).toBeNull();
    });

    it("matches regardless of the order the names are requested in", () => {
        const scope = prefetched(["cart", "customer"]);

        expect(takeSectionPrefetch(["customer", "cart"], scope)).not.toBeNull();
    });

    it("returns null when nothing was prefetched or the global is malformed", () => {
        expect(takeSectionPrefetch(["cart"], {})).toBeNull();
        expect(takeSectionPrefetch(["cart"], undefined)).toBeNull();
        expect(
            takeSectionPrefetch(["cart"], { __MAGE_OBSIDIAN_SECTION_PREFETCH__: {} }),
        ).toBeNull();
        expect(
            takeSectionPrefetch(["cart"], {
                __MAGE_OBSIDIAN_SECTION_PREFETCH__: { sections: ["cart"], data: "nope" },
            }),
        ).toBeNull();
    });
});

describe("sections kept per website", () => {
    const KEYS = { sections: "sections", version: "version", website: "website" };

    const storage = (initial = {}) => {
        const data = { ...initial };
        return {
            data,
            getItem: (key) => (key in data ? data[key] : null),
            setItem: (key, value) => {
                data[key] = value;
            },
            removeItem: (key) => {
                delete data[key];
            },
        };
    };

    it("writes the website id with what it caches", () => {
        const store = storage();

        writeScopedSections(store, KEYS, { cart: { count: 2 } }, 4, "v1");

        expect(JSON.parse(store.data.sections)).toEqual({ cart: { count: 2 } });
        expect(store.data.website).toBe("4");
        expect(store.data.version).toBe("v1");
    });

    it("hands back what was cached for the same website", () => {
        const store = storage({ sections: JSON.stringify({ cart: { count: 2 } }), website: "4" });

        expect(readScopedSections(store, KEYS, 4)).toEqual({ cart: { count: 2 } });
    });

    it("discards what another website cached on the same origin, and the version that vouched for it", () => {
        const store = storage({
            sections: JSON.stringify({ cart: { count: 2 } }),
            version: "v1",
            website: "4",
        });

        expect(readScopedSections(store, KEYS, 7)).toEqual({});
        expect(store.data).toEqual({});
    });

    it("discards what was cached before the website was recorded, since it cannot be vouched for", () => {
        const store = storage({ sections: JSON.stringify({ cart: { count: 2 } }), version: "v1" });

        expect(readScopedSections(store, KEYS, 4)).toEqual({});
        expect(store.data).toEqual({});
    });

    it("has nothing to discard when nothing was cached", () => {
        const store = storage();

        expect(readScopedSections(store, KEYS, 4)).toEqual({});
    });

    it("keeps everything when the page does not say which website it is", () => {
        const store = storage({ sections: JSON.stringify({ cart: { count: 2 } }), website: "4" });

        expect(readScopedSections(store, KEYS, null)).toEqual({ cart: { count: 2 } });
    });

    it("does not stamp a website the page never named", () => {
        const store = storage();

        writeScopedSections(store, KEYS, {}, null);

        expect(store.data).not.toHaveProperty("website");
    });
});

describe("sectionScope", () => {
    it("is the website id alone when the page names no view or currency", () => {
        expect(sectionScope({ websiteId: 4 })).toBe("4");
    });

    it("joins website, view and currency when the page names them", () => {
        expect(sectionScope({ websiteId: 4, storeId: 2, currency: "EUR" })).toBe("4|2|EUR");
    });

    it("keeps the slots apart when only one of view or currency is named", () => {
        expect(sectionScope({ websiteId: 4, currency: "EUR" })).toBe("4||EUR");
        expect(sectionScope({ websiteId: 4, storeId: 2 })).toBe("4|2|");
    });

    it("is null when there is no site config or no website", () => {
        expect(sectionScope(null)).toBeNull();
        expect(sectionScope(undefined)).toBeNull();
        expect(sectionScope({})).toBeNull();
    });
});

describe("sections kept per website, view and currency", () => {
    const KEYS = { sections: "sections", version: "version", website: "website" };

    const storage = (initial = {}) => {
        const data = { ...initial };
        return {
            data,
            getItem: (key) => (key in data ? data[key] : null),
            setItem: (key, value) => {
                data[key] = value;
            },
            removeItem: (key) => {
                delete data[key];
            },
        };
    };

    const cached = (scope) =>
        storage({
            sections: JSON.stringify({ cart: { subtotal: "$10" } }),
            version: "v1",
            website: scope,
        });

    it("discards the cart cached in dollars once the page is in euros", () => {
        const store = cached("1|1|USD");

        expect(
            readScopedSections(
                store,
                KEYS,
                sectionScope({ websiteId: 1, storeId: 1, currency: "EUR" }),
            ),
        ).toEqual({});
        expect(store.data).toEqual({});
    });

    it("discards what another store view cached", () => {
        const store = cached("1|1|USD");

        expect(
            readScopedSections(
                store,
                KEYS,
                sectionScope({ websiteId: 1, storeId: 2, currency: "USD" }),
            ),
        ).toEqual({});
    });

    it("keeps what was cached for the same website, view and currency", () => {
        const store = cached("1|1|USD");

        expect(
            readScopedSections(
                store,
                KEYS,
                sectionScope({ websiteId: 1, storeId: 1, currency: "USD" }),
            ),
        ).toEqual({
            cart: { subtotal: "$10" },
        });
    });

    it("behaves as before when the page names only the website", () => {
        const store = cached("1");

        expect(readScopedSections(store, KEYS, sectionScope({ websiteId: 1 }))).toEqual({
            cart: { subtotal: "$10" },
        });
        expect(readScopedSections(cached("1"), KEYS, sectionScope({ websiteId: 2 }))).toEqual({});
    });

    it("stamps the composite scope with what it caches", () => {
        const store = storage();

        writeScopedSections(
            store,
            KEYS,
            { cart: {} },
            sectionScope({ websiteId: 1, storeId: 1, currency: "EUR" }),
            "v2",
        );

        expect(store.data.website).toBe("1|1|EUR");
    });
});

const memoryStorage = (initial = {}) => {
    const data = { ...initial };
    return {
        data,
        getItem: (key) => (key in data ? data[key] : null),
        setItem: (key, value) => {
            data[key] = String(value);
        },
        removeItem: (key) => {
            delete data[key];
        },
    };
};

describe("private sections bound to the session", () => {
    const KEYS = {
        sections: "sections",
        version: "version",
        website: "website",
        session: "session",
        expires: "expires",
    };
    const NOW = 10_000;
    const policy = (overrides = {}) => ({
        cookies: "mage-cache-sessid=m1; private_content_version=v1",
        sessionCookie: "mage-cache-sessid",
        versionCookie: "private_content_version",
        lifetimeSeconds: 3600,
        nowSeconds: NOW,
        ...overrides,
    });
    const live = (overrides = {}) =>
        memoryStorage({
            sections: JSON.stringify({ customer: { email: "a@example.com" } }),
            version: "v1",
            website: "1",
            session: "m1",
            expires: String(NOW + 60),
            ...overrides,
        });

    it("keeps the sections of the session that cached them while it is still alive", () => {
        expect(sectionSessionEnded(live(), KEYS, policy())).toBe(false);
    });

    it("ends once the session cookie lifetime has run out since the last server contact", () => {
        expect(sectionSessionEnded(live({ expires: String(NOW) }), KEYS, policy())).toBe(true);
        expect(sectionSessionEnded(live({ expires: String(NOW - 1) }), KEYS, policy())).toBe(true);
    });

    it("ends when no deadline was recorded, so a snapshot from before this rule is not trusted", () => {
        const store = live();
        delete store.data.expires;

        expect(sectionSessionEnded(store, KEYS, policy())).toBe(true);
    });

    it("does not age out by time when the session cookie lasts until the browser closes", () => {
        const store = live({ expires: String(NOW - 1) });

        expect(sectionSessionEnded(store, KEYS, policy({ lifetimeSeconds: 0 }))).toBe(false);
    });

    it("ends on logout, when the server deletes the session marker", () => {
        const cookies = "private_content_version=v1";

        expect(sectionSessionEnded(live(), KEYS, policy({ cookies }))).toBe(true);
    });

    it("ends when the session marker belongs to another session", () => {
        const cookies = "mage-cache-sessid=m2; private_content_version=v1";

        expect(sectionSessionEnded(live(), KEYS, policy({ cookies }))).toBe(true);
    });

    it("ends when the snapshot was cached without recording its session marker", () => {
        const store = live();
        delete store.data.session;

        expect(sectionSessionEnded(store, KEYS, policy())).toBe(true);
    });

    it("ends when the private content version cookie disappears", () => {
        const cookies = "mage-cache-sessid=m1";

        expect(sectionSessionEnded(live(), KEYS, policy({ cookies }))).toBe(true);
    });

    it("leaves a moved version to the reload, as it moves on every POST of the same session", () => {
        const cookies = "mage-cache-sessid=m1; private_content_version=v2";

        expect(sectionSessionEnded(live(), KEYS, policy({ cookies }))).toBe(false);
    });

    it("does not miss a version that was never synced", () => {
        const cookies = "mage-cache-sessid=m1";

        expect(sectionSessionEnded(live({ version: "" }), KEYS, policy({ cookies }))).toBe(false);
    });

    it("survives a session cookie with a malformed escape", () => {
        const cookies = "mage-cache-sessid=%E0%A4%A; private_content_version=v1";

        expect(() => sectionSessionEnded(live(), KEYS, policy({ cookies }))).not.toThrow();
        expect(sectionSessionEnded(live(), KEYS, policy({ cookies }))).toBe(true);
        expect(sectionSessionEnded(live({ session: "%E0%A4%A" }), KEYS, policy({ cookies }))).toBe(
            false,
        );
    });

    it("checks only what the binding configured", () => {
        const store = memoryStorage({ sections: "{}", version: "v1" });
        const bare = { sections: "sections", version: "version", website: "website" };

        expect(
            sectionSessionEnded(store, bare, policy({ cookies: "private_content_version=v1" })),
        ).toBe(false);
        expect(
            sectionSessionEnded(
                store,
                bare,
                policy({ cookies: "", sessionCookie: "", versionCookie: "" }),
            ),
        ).toBe(false);
    });

    it("forgets every private section, its bookkeeping and the tab-only copy", () => {
        const store = live();
        const tab = memoryStorage({ sections: JSON.stringify({ "obsidian-checkout": {} }) });

        clearSectionStorage(store, KEYS, { storage: tab, names: ["obsidian-checkout"] });

        expect(store.data).toEqual({});
        expect(tab.data).toEqual({});
    });

    it("records the session marker and a deadline one cookie lifetime away", () => {
        const store = memoryStorage();

        stampSectionSession(store, KEYS, "m9");
        extendSectionSession(store, KEYS, 3600, NOW);

        expect(store.data).toEqual({ session: "m9", expires: String(NOW + 3600) });
    });

    it("drops the deadline when the session cookie has no lifetime", () => {
        const store = memoryStorage({ expires: "1" });

        extendSectionSession(store, KEYS, 0, NOW);

        expect(store.data).toEqual({});
    });

    it("records nothing for keys the binding did not configure", () => {
        const store = memoryStorage();
        const bare = { sections: "sections", version: "version", website: "website" };

        stampSectionSession(store, bare, "m9");
        extendSectionSession(store, bare, 3600, NOW);

        expect(store.data).toEqual({});
    });

    it("creates a fresh random marker every time", () => {
        const first = createSessionMarker();

        expect(first).toMatch(/^[0-9a-f]{32}$/);
        expect(createSessionMarker()).not.toBe(first);
        expect(createSessionMarker(undefined)).toMatch(/^[0-9a-f]{32}$/);
    });
});

describe("sections kept to the tab", () => {
    const KEYS = { sections: "sections", version: "version", website: "website" };
    const NAMES = ["obsidian-checkout"];

    it("splits sections between the shared and the tab-only set", () => {
        expect(
            partitionSections({ cart: { qty: 1 }, "obsidian-checkout": { masked: "x" } }, NAMES),
        ).toEqual([{ cart: { qty: 1 } }, { "obsidian-checkout": { masked: "x" } }]);
        expect(partitionSections(null, NAMES)).toEqual([{}, {}]);
    });

    it("writes the tab-only sections to the tab storage and the rest to the shared one", () => {
        const shared = memoryStorage();
        const tab = memoryStorage();

        writeScopedSections(
            shared,
            KEYS,
            { cart: { qty: 1 }, "obsidian-checkout": { masked: "x" } },
            1,
            "v1",
            { storage: tab, names: NAMES },
        );

        expect(JSON.parse(shared.data.sections)).toEqual({ cart: { qty: 1 } });
        expect(JSON.parse(tab.data.sections)).toEqual({ "obsidian-checkout": { masked: "x" } });
    });

    it("reads both back as one map", () => {
        const shared = memoryStorage({
            sections: JSON.stringify({ cart: { qty: 1 } }),
            website: "1",
        });
        const tab = memoryStorage({
            sections: JSON.stringify({ "obsidian-checkout": { masked: "x" } }),
        });

        expect(readScopedSections(shared, KEYS, 1, { storage: tab, names: NAMES })).toEqual({
            cart: { qty: 1 },
            "obsidian-checkout": { masked: "x" },
        });
    });

    it("does not hand out a tab-only section a shared storage still holds from before", () => {
        const shared = memoryStorage({
            sections: JSON.stringify({ cart: { qty: 1 }, "obsidian-checkout": { masked: "x" } }),
            website: "1",
        });

        expect(
            readScopedSections(shared, KEYS, 1, { storage: memoryStorage(), names: NAMES }),
        ).toEqual({ cart: { qty: 1 } });
    });

    it("discards the tab-only copy with the rest when the website changes", () => {
        const shared = memoryStorage({ sections: "{}", website: "4" });
        const tab = memoryStorage({ sections: JSON.stringify({ "obsidian-checkout": {} }) });

        expect(readScopedSections(shared, KEYS, 7, { storage: tab, names: NAMES })).toEqual({});
        expect(tab.data).toEqual({});
    });

    it("evicts tab-only sections when cross-tab session or version moves", () => {
        const SESSION_KEYS = { ...KEYS, session: "session", sectionVersions: "versionMap" };
        const shared = memoryStorage({ session: "m1" });
        const tab = memoryStorage();

        writeScopedSections(
            shared,
            SESSION_KEYS,
            { cart: { qty: 1 }, "obsidian-checkout": { masked: "q1" } },
            1,
            "v1",
            { storage: tab, names: NAMES },
            { cart: "v1", "obsidian-checkout": "v1" },
            "v1",
        );

        expect(
            readScopedSections(shared, SESSION_KEYS, 1, { storage: tab, names: NAMES }, "v1"),
        ).toEqual({
            cart: { qty: 1 },
            "obsidian-checkout": { masked: "q1" },
        });
        expect(
            readSectionVersions(
                shared,
                SESSION_KEYS,
                { cart: { qty: 1 }, "obsidian-checkout": { masked: "q1" } },
                { storage: tab, names: NAMES },
            ),
        ).toEqual({ cart: "v1", "obsidian-checkout": "v1" });
        expect(
            isSectionVersionStale(
                { "obsidian-checkout": { masked: "q1" } },
                { "obsidian-checkout": "v1" },
                "obsidian-checkout",
                "v1",
            ),
        ).toBe(false);
        expect(
            isSectionVersionStale(
                { "obsidian-checkout": { masked: "q1" } },
                { "obsidian-checkout": "v1" },
                "obsidian-checkout",
                "v2",
            ),
        ).toBe(true);

        shared.setItem("session", "m2");
        expect(
            readScopedSections(shared, SESSION_KEYS, 1, { storage: tab, names: NAMES }, "v1"),
        ).toEqual({ cart: { qty: 1 } });
        expect(tab.data).toEqual({});
    });
});

describe("request decorators", () => {
    it("applies registered decorators in order and supports unregistering", () => {
        const scope = {};
        const offA = registerRequestDecorator(
            (init, url) => ({
                ...init,
                headers: { "X-First": "1", "X-Url": url },
            }),
            scope,
        );
        registerRequestDecorator((init) => {
            init.headers["X-Second"] = "2";
        }, scope);

        const decorated = applyRequestDecorators(
            {
                credentials: "same-origin",
                headers: { "X-Requested-With": "XMLHttpRequest" },
            },
            "/es/customer/section/load/",
            scope,
        );

        expect(decorated.credentials).toBe("same-origin");
        expect(decorated.headers).toEqual({
            "X-Requested-With": "XMLHttpRequest",
            "X-First": "1",
            "X-Url": "/es/customer/section/load/",
            "X-Second": "2",
        });

        offA();
        const afterOff = applyRequestDecorators(
            { headers: { "X-Requested-With": "XMLHttpRequest" } },
            "/es/customer/section/load/",
            scope,
        );
        expect(afterOff.headers).toEqual({
            "X-Requested-With": "XMLHttpRequest",
            "X-Second": "2",
        });

        clearRequestDecorators(scope);
        expect(applyRequestDecorators({ headers: {} }, "/x", scope).headers).toEqual({});
    });
});
