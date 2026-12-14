// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { describe, expect, test } from "vitest";
import { mergeConfig } from "#core/mergeConfig.ts";
import type { ModuleConfig } from "#core/moduleResolver.ts";
import type { ThemeConfig } from "#core/themeResolverSync.ts";

describe("mergeConfig prototype pollution guards", () => {
    test("ignores __proto__, constructor, and prototype at the top level", () => {
        const malicious = JSON.parse(
            '{"__proto__":{"pollutedTop":true},"constructor":{"prototype":{"pollutedCtor":true}},"prototype":{"pollutedProto":true},"safe":42}',
        ) as Record<string, unknown>;

        const merged = mergeConfig({ existing: "ok" }, malicious);

        expect(merged).toEqual({ existing: "ok", safe: 42 });
        expect(({} as Record<string, unknown>).pollutedTop).toBeUndefined();
        expect(({} as Record<string, unknown>).pollutedCtor).toBeUndefined();
        expect(({} as Record<string, unknown>).pollutedProto).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(merged, "__proto__")).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(merged, "constructor")).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(merged, "prototype")).toBe(false);
    });

    test("ignores dangerous keys at nested levels, source-only branches, target-only branches, and inside arrays", () => {
        const maliciousTarget = JSON.parse(
            '{"onlyTarget":{"__proto__":{"pollutedTarget":true},"keep":1},"nested":{"constructor":{"prototype":{"pollutedNested":true}},"a":1}}',
        ) as Record<string, unknown>;
        const maliciousSource = JSON.parse(
            '{"nested":{"__proto__":{"pollutedDeep":true},"b":2},"onlySource":{"prototype":{"pollutedBranch":true},"c":3},"items":[{"__proto__":{"pollutedArray":true},"id":7}]}',
        ) as Record<string, unknown>;

        const merged = mergeConfig(maliciousTarget, maliciousSource);

        expect(merged).toEqual({
            onlyTarget: { keep: 1 },
            nested: { a: 1, b: 2 },
            onlySource: { c: 3 },
            items: [{ id: 7 }],
        });
        expect(({} as Record<string, unknown>).pollutedTarget).toBeUndefined();
        expect(({} as Record<string, unknown>).pollutedNested).toBeUndefined();
        expect(({} as Record<string, unknown>).pollutedDeep).toBeUndefined();
        expect(({} as Record<string, unknown>).pollutedBranch).toBeUndefined();
        expect(({} as Record<string, unknown>).pollutedArray).toBeUndefined();
    });

    test("does not invoke getters attached to dangerous keys", () => {
        let invoked = false;
        const source: Record<string, unknown> = { valid: true };
        Object.defineProperty(source, "constructor", {
            enumerable: true,
            get() {
                invoked = true;
                return { prototype: { hacked: true } };
            },
        });

        const merged = mergeConfig({ base: 1 }, source);

        expect(invoked).toBe(false);
        expect(merged).toEqual({ base: 1, valid: true });
    });
});

describe("mergeConfig arrays and nested plain objects", () => {
    test("concatenates arrays in order without mutating inputs or sharing nested references", () => {
        const target = {
            list: ["a", "b"],
            packages: [{ package: "pinia", exposePath: "pinia" }],
        };
        const source = {
            list: ["c"],
            packages: [{ package: "@vueuse/core", exposePath: "@vueuse/core" }],
        };

        const merged = mergeConfig(target, source);
        merged.list.push("mutated");
        merged.packages[0].exposePath = "changed";

        expect(target.list).toEqual(["a", "b"]);
        expect(source.list).toEqual(["c"]);
        expect(target.packages[0].exposePath).toBe("pinia");
        expect(merged.packages).toEqual([
            { package: "pinia", exposePath: "changed" },
            { package: "@vueuse/core", exposePath: "@vueuse/core" },
        ]);
    });

    test("recursively merges plain objects immutably including null-prototype objects", () => {
        const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
            fromNullProto: true,
            shared: "parent",
        });
        const target = {
            vue: { runtimeOnly: false, customFlag: "keep" },
            extra: nullProto,
        };
        const source = {
            vue: { runtimeOnly: true },
            extra: { shared: "child", added: 10 },
        };

        const merged = mergeConfig(target, source);
        (merged.vue as Record<string, unknown>).customFlag = "changed";

        expect(merged).toEqual({
            vue: { runtimeOnly: true, customFlag: "changed" },
            extra: { fromNullProto: true, shared: "child", added: 10 },
        });
        expect(target.vue).toEqual({ runtimeOnly: false, customFlag: "keep" });
        expect(source.vue).toEqual({ runtimeOnly: true });
    });

    test("replaces non-plain objects atomically instead of flattening them", () => {
        class CustomBox {
            value: string;
            constructor(value: string) {
                this.value = value;
            }
        }

        const firstDate = new Date("2026-01-01T00:00:00.000Z");
        const secondDate = new Date("2026-06-01T00:00:00.000Z");
        const box = new CustomBox("fresh");

        const merged = mergeConfig(
            { at: firstDate, pattern: /foo/g, box: new CustomBox("old") },
            { at: secondDate, pattern: /bar/i, box },
        );

        expect(merged.at).toBe(secondDate);
        expect(merged.pattern).toEqual(/bar/i);
        expect(merged.box).toBe(box);
    });
});

describe("mergeConfig undefined and override semantics", () => {
    test("does not overwrite existing values with undefined while allowing false, 0, empty string, and null", () => {
        const target = {
            keepNumber: 5,
            keepObject: { nested: "yes" },
            keepArray: ["x"],
            boolVal: true,
            numVal: 10,
            strVal: "non-empty",
            nullableVal: "present" as string | null,
        };
        const source = {
            keepNumber: undefined,
            keepObject: undefined,
            keepArray: undefined,
            onlyUndefined: undefined,
            boolVal: false,
            numVal: 0,
            strVal: "",
            nullableVal: null,
        };

        const merged = mergeConfig(target, source);

        expect(merged).toEqual({
            keepNumber: 5,
            keepObject: { nested: "yes" },
            keepArray: ["x"],
            boolVal: false,
            numVal: 0,
            strVal: "",
            nullableVal: null,
        });
        expect("onlyUndefined" in merged).toBe(false);
    });

    test("allows scalar to replace array and array to replace scalar", () => {
        const arrayToAll = mergeConfig<ThemeConfig>(
            { ignoredCssFromModules: ["Vendor_A"] },
            { ignoredCssFromModules: "all" },
        );
        const allToArray = mergeConfig<ThemeConfig>(
            { ignoredCssFromModules: "all" },
            { ignoredCssFromModules: ["Vendor_B"] },
        );

        expect(arrayToAll.ignoredCssFromModules).toBe("all");
        expect(allToArray.ignoredCssFromModules).toEqual(["Vendor_B"]);
    });
});

describe("mergeConfig real resolver shapes", () => {
    test("merges ThemeConfig inheritance chain matching themeResolverSync semantics", () => {
        const baseTheme: ThemeConfig = {
            includeCssSourceFromParentThemes: false,
            ignoredCssFromModules: ["Vendor_Legacy"],
            exposeNpmPackages: [{ package: "pinia", exposePath: "pinia" }],
            vue: { runtimeOnly: false, devtools: false },
        };
        const parentTheme: ThemeConfig = {
            ignoredCssFromModules: ["Vendor_Catalog"],
            exposeNpmPackages: [{ package: "@vueuse/core", exposePath: "@vueuse/core" }],
            vue: { runtimeOnly: true },
        };
        const childTheme: ThemeConfig = {
            includeCssSourceFromParentThemes: true,
            ignoredCssFromModules: ["Vendor_Checkout"],
            scanCmsContent: true,
        };

        let resolved = mergeConfig<ThemeConfig>({}, childTheme);
        for (const ancestor of [parentTheme, baseTheme]) {
            resolved = mergeConfig<ThemeConfig>(ancestor, resolved);
        }

        expect(resolved).toEqual({
            includeCssSourceFromParentThemes: true,
            ignoredCssFromModules: ["Vendor_Legacy", "Vendor_Catalog", "Vendor_Checkout"],
            exposeNpmPackages: [
                { package: "pinia", exposePath: "pinia" },
                { package: "@vueuse/core", exposePath: "@vueuse/core" },
            ],
            scanCmsContent: true,
            vue: { runtimeOnly: true, devtools: false },
        });
    });

    test("reduces multiple ModuleConfig objects matching moduleResolver semantics", () => {
        const configs: ModuleConfig[] = [
            {
                interceptors: {
                    "Magento_Catalog/js/price": ["Vendor_A/js/pricePlugin"],
                },
                features: { quickView: true, ssr: false },
            },
            {
                interceptors: {
                    "Magento_Catalog/js/price": ["Vendor_B/js/pricePlugin"],
                    "Magento_Checkout/js/cart": ["Vendor_B/js/cartPlugin"],
                },
                features: { ssr: true },
            },
        ];

        const merged = configs.reduce<ModuleConfig>(
            (acc, config) => mergeConfig<ModuleConfig>(acc, config),
            {},
        );

        expect(merged).toEqual({
            interceptors: {
                "Magento_Catalog/js/price": ["Vendor_A/js/pricePlugin", "Vendor_B/js/pricePlugin"],
                "Magento_Checkout/js/cart": ["Vendor_B/js/cartPlugin"],
            },
            features: { quickView: true, ssr: true },
        });
    });
});
