// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";
import createMockConfigResolver from "../__mocks__/configResolver.js";

let scenarios = [
    {
        scenario: "a",
        themes: [
            {
                code: "Vendor/theme-a",
                expected: {
                    includeCssSourceFromParentThemes: true,
                    ignoredCssFromModules: ["Vendor_ModuleNameA"],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: false },
                },
            },
            {
                code: "Vendor/theme-b",
                expected: {
                    includeCssSourceFromParentThemes: true,
                    ignoredCssFromModules: ["Vendor_ModuleNameA", "Vendor_ModuleNameNoConfig"],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: false },
                },
            },
            {
                code: "Vendor/theme-c",
                expected: {
                    includeCssSourceFromParentThemes: true,
                    ignoredCssFromModules: ["Vendor_ModuleNameA", "Vendor_ModuleNameNoConfig"],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: false },
                },
            },
            {
                code: "Vendor/theme-d",
                expected: {
                    includeCssSourceFromParentThemes: false,
                    ignoredCssFromModules: [],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: false },
                },
            },
        ],
    },
    {
        scenario: "c",
        themes: [
            {
                code: "Vendor/stack-base",
                expected: {
                    includeCssSourceFromParentThemes: false,
                    ignoredCssFromModules: [],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: false },
                },
            },
            {
                code: "Vendor/stack-skin",
                expected: {
                    includeCssSourceFromParentThemes: false,
                    ignoredCssFromModules: [],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: true },
                },
            },
            {
                code: "Vendor/stack-child",
                expected: {
                    includeCssSourceFromParentThemes: true,
                    ignoredCssFromModules: [],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: true },
                },
            },
            {
                code: "Vendor/stack-bare",
                expected: {
                    includeCssSourceFromParentThemes: true,
                    ignoredCssFromModules: [],
                    exposeNpmPackages: [],
                    vue: { runtimeOnly: true },
                },
            },
        ],
    },
];

async function setupThemeResolver(scenario) {
    const mock = createMockConfigResolver(scenario);

    vi.doMock("#core/configResolver.ts", () => ({
        ...mock,
        __esModule: true,
    }));

    const resolver = await import("#core/themeResolverSync.ts");
    return resolver.default;
}

describe("getThemeConfig", () => {
    let themeResolver;

    beforeEach(() => {
        vi.resetModules();
    });

    test.each(
        scenarios.flatMap(({ scenario, themes }) =>
            themes.map(({ code, expected }) => [scenario, code, expected]),
        ),
    )('Scenario "%s", Theme "%s"', async (scenario, code, expected) => {
        themeResolver = await setupThemeResolver(scenario);

        const result = await themeResolver.getThemeConfig(code);

        expect(result).toEqual(
            expected,
            `Expected:\n${JSON.stringify(expected, null, 2)}\nReceived:\n${JSON.stringify(result, null, 2)}\nScenario: "${scenario}", Theme: "${code}"`,
        );
    });
});

describe("themeResolverSync cache invalidation", () => {
    let tempRoot;
    let parentDir;
    let childDir;
    let contractHash;

    beforeEach(() => {
        vi.resetModules();
        contractHash = "hash-1";
        tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mo-theme-resolver-"));
        parentDir = path.join(tempRoot, "parent");
        childDir = path.join(tempRoot, "child");
        fs.mkdirSync(path.join(parentDir, "web"), { recursive: true });
        fs.mkdirSync(path.join(childDir, "web"), { recursive: true });
    });

    afterEach(() => {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    });

    function writeConfig(themeDir, body, mtimeSeconds) {
        const filePath = path.join(themeDir, "web", "theme.config.js");
        fs.writeFileSync(filePath, body, "utf8");
        if (mtimeSeconds !== undefined) {
            const date = new Date(mtimeSeconds * 1000);
            fs.utimesSync(filePath, date, date);
        }
    }

    async function loadResolver() {
        const config = {
            THEME_CONFIG_FILE: "theme.config.js",
            themes: {
                "Vendor/parent": { src: parentDir, parent: null },
                "Vendor/child": { src: childDir, parent: "Vendor/parent" },
            },
        };
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: {
                getMagentoConfig: () => config,
                getContractHash: () => contractHash,
                getThemeDefinition: (name) => config.themes[name],
            },
        }));
        const mod = await import("#core/themeResolverSync.ts");
        return mod.default;
    }

    test("reloads theme.config.js when its mtime changes", async () => {
        writeConfig(childDir, "export default { ignoredCssFromModules: ['Mod_A'] };\n", 1700000000);
        const resolver = await loadResolver();

        const first = await resolver.getThemeConfig("Vendor/child");
        expect(first.ignoredCssFromModules).toEqual(["Mod_A"]);

        writeConfig(childDir, "export default { ignoredCssFromModules: ['Mod_B'] };\n", 1700000010);
        const second = await resolver.getThemeConfig("Vendor/child");
        expect(second.ignoredCssFromModules).toEqual(["Mod_B"]);
    });

    test("invalidates child theme config when a parent theme.config.js changes", async () => {
        writeConfig(parentDir, "export default { vue: { runtimeOnly: false } };\n", 1700000000);
        writeConfig(childDir, "export default {};\n", 1700000000);
        const resolver = await loadResolver();

        const first = await resolver.getThemeConfig("Vendor/child");
        expect(first.vue.runtimeOnly).toBe(false);

        writeConfig(parentDir, "export default { vue: { runtimeOnly: true } };\n", 1700000010);
        const second = await resolver.getThemeConfig("Vendor/child");
        expect(second.vue.runtimeOnly).toBe(true);
    });

    test("reloads after explicit invalidateTheme even with identical mtime", async () => {
        writeConfig(childDir, "export default { ignoredCssFromModules: ['Mod_A'] };\n", 1700000000);
        const resolver = await loadResolver();

        const first = await resolver.getThemeConfig("Vendor/child");
        expect(first.ignoredCssFromModules).toEqual(["Mod_A"]);

        writeConfig(childDir, "export default { ignoredCssFromModules: ['Mod_C'] };\n", 1700000000);
        resolver.invalidateTheme("Vendor/child");
        const second = await resolver.getThemeConfig("Vendor/child");
        expect(second.ignoredCssFromModules).toEqual(["Mod_C"]);
    });

    test("invalidates cache when contract hash changes", async () => {
        writeConfig(childDir, "export default { ignoredCssFromModules: ['Mod_A'] };\n", 1700000000);
        const resolver = await loadResolver();

        const first = await resolver.getThemeConfig("Vendor/child");
        contractHash = "hash-2";
        const second = await resolver.getThemeConfig("Vendor/child");

        expect(second).not.toBe(first);
    });
});
