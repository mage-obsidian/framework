// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";
import createMockConfigResolver from "../__mocks__/configResolver.js";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCENARIOS = path.resolve(__dirname, "../magento_scenarios");
const abs = (p) => path.resolve(SCENARIOS, p);

describe("getCssImports", () => {
    beforeEach(async () => {
        vi.resetModules();
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver("a").default,
        }));
        // The component list is read from a .precompiled artifact a build writes;
        // the layer declaration does not depend on it.
        const moduleResolver = await vi.importActual("#core/moduleResolver.ts");
        vi.doMock("#core/moduleResolver.ts", () => ({
            ...moduleResolver,
            getAllJsVueFilesWithInheritanceCached: vi.fn(async () => ({})),
        }));
    });

    test("declares the layer order before anything else", async () => {
        const getCssImports = (await import("#core/cssResolver.ts")).default;

        const out = await getCssImports("Vendor/theme-a");

        expect(out.startsWith("@layer theme, base, components, utilities;\n")).toBe(true);
    });

    test("declares it ahead of every @import, or the browser drops the statement", async () => {
        const getCssImports = (await import("#core/cssResolver.ts")).default;

        const out = await getCssImports("Vendor/theme-a");

        expect(out.indexOf("@layer theme")).toBeLessThan(out.indexOf("@import"));
    });
});

describe("theme CSS chain", () => {
    const themeImport = (theme) =>
        `@import "${abs(`app/design/frontend/Vendor/${theme}/web/css/theme.source.css`)}";`;

    async function cssImportsFor(scenario, theme) {
        vi.resetModules();
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver(scenario).default,
        }));
        const moduleResolver = await vi.importActual("#core/moduleResolver.ts");
        vi.doMock("#core/moduleResolver.ts", () => ({
            ...moduleResolver,
            getAllJsVueFilesWithInheritanceCached: vi.fn(async () => ({})),
        }));
        const getCssImports = (await import("#core/cssResolver.ts")).default;
        return getCssImports(theme);
    }

    test("a child stops at the first ancestor that stands alone", async () => {
        const out = await cssImportsFor("c", "Vendor/stack-child");

        expect(out).toContain(themeImport("stack-skin"));
        expect(out).toContain(themeImport("stack-child"));
        expect(out).not.toContain(themeImport("stack-base"));
        expect(out.indexOf(themeImport("stack-skin"))).toBeLessThan(
            out.indexOf(themeImport("stack-child")),
        );
    });

    test("a child without a theme.config.js builds as one with an empty config", async () => {
        const out = await cssImportsFor("c", "Vendor/stack-bare");

        expect(out).toContain(themeImport("stack-skin"));
        expect(out).toContain(themeImport("stack-bare"));
        expect(out).not.toContain(themeImport("stack-base"));
    });

    test("a theme that stands alone imports only its own source", async () => {
        const out = await cssImportsFor("c", "Vendor/stack-skin");

        expect(out).toContain(themeImport("stack-skin"));
        expect(out).not.toContain(themeImport("stack-base"));
    });

    test("without a standalone ancestor the whole chain is imported from the root", async () => {
        const out = await cssImportsFor("a", "Vendor/theme-c");

        const order = ["theme-a", "theme-b", "theme-c"].map((t) => out.indexOf(themeImport(t)));
        expect(order.every((i) => i >= 0)).toBe(true);
        expect(order).toEqual([...order].sort((x, y) => x - y));
    });
});

describe("getTemplateSources", () => {
    beforeEach(() => {
        vi.resetModules();
    });

    test("emits a @source for every theme in the inheritance chain", async () => {
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver("a").default,
        }));
        const { getTemplateSources } = await import("#core/cssResolver.ts");

        // theme-c -> theme-b -> theme-a
        const out = await getTemplateSources("Vendor/theme-c");

        expect(out).toContain(`@source "${abs("app/design/frontend/Vendor/theme-c")}"`);
        expect(out).toContain(`@source "${abs("app/design/frontend/Vendor/theme-b")}"`);
        expect(out).toContain(`@source "${abs("app/design/frontend/Vendor/theme-a")}"`);
    });

    test("emits a @source for module template dirs that exist and skips those that don't", async () => {
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver("a").default,
        }));
        const { getTemplateSources } = await import("#core/cssResolver.ts");

        const out = await getTemplateSources("Vendor/theme-a");

        // ModuleNameC has view/frontend/templates in the fixtures, A and B don't.
        expect(out).toContain(
            `@source "${abs("app/code/Vendor/ModuleNameC/view/frontend/templates")}"`,
        );
        expect(out).not.toContain(
            `@source "${abs("app/code/Vendor/ModuleNameA/view/frontend/templates")}"`,
        );
        expect(out).not.toContain(
            `@source "${abs("app/code/Vendor/ModuleNameB/view/frontend/templates")}"`,
        );
    });

    test("skips modules listed in ignoredTailwindConfigFromModules but keeps the theme chain", async () => {
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver("a").default,
        }));
        vi.doMock("#core/themeResolverSync.ts", () => ({
            __esModule: true,
            default: {
                getThemeConfig: vi.fn(async () => ({
                    ignoredTailwindConfigFromModules: ["Vendor_ModuleNameC"],
                })),
            },
        }));
        const { getTemplateSources } = await import("#core/cssResolver.ts");

        const out = await getTemplateSources("Vendor/theme-a");

        // ModuleNameC is opted out -> its templates dir must not be scanned.
        expect(out).not.toContain(
            `@source "${abs("app/code/Vendor/ModuleNameC/view/frontend/templates")}"`,
        );
        // The theme itself is always scanned.
        expect(out).toContain(`@source "${abs("app/design/frontend/Vendor/theme-a")}"`);
    });

    test("'all' opts every module out of scanning but still emits the theme chain", async () => {
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver("a").default,
        }));
        vi.doMock("#core/themeResolverSync.ts", () => ({
            __esModule: true,
            default: {
                getThemeConfig: vi.fn(async () => ({
                    ignoredTailwindConfigFromModules: "all",
                })),
            },
        }));
        const { getTemplateSources } = await import("#core/cssResolver.ts");

        const out = await getTemplateSources("Vendor/theme-c"); // c -> b -> a

        expect(out).not.toContain("view/frontend/templates");
        expect(out).toContain(`@source "${abs("app/design/frontend/Vendor/theme-c")}"`);
        expect(out).toContain(`@source "${abs("app/design/frontend/Vendor/theme-b")}"`);
        expect(out).toContain(`@source "${abs("app/design/frontend/Vendor/theme-a")}"`);
    });

    describe("exported CMS content", () => {
        const mockCmsDir = async (dir) => {
            const actual = await vi.importActual("#config/default.ts");
            vi.doMock("#config/default.ts", () => ({ ...actual, CMS_CONTENT_DIR: dir }));
        };

        beforeEach(() => {
            vi.doMock("#core/configResolver.ts", () => ({
                __esModule: true,
                default: createMockConfigResolver("a").default,
            }));
        });

        test("emits a @source for it once the export has run", async () => {
            await mockCmsDir(SCENARIOS);
            const { getTemplateSources } = await import("#core/cssResolver.ts");

            expect(await getTemplateSources("Vendor/theme-a")).toContain(`@source "${SCENARIOS}"`);
        });

        test("emits nothing when the export has never run", async () => {
            const missing = abs("var/mage-obsidian/cms");
            await mockCmsDir(missing);
            const { getTemplateSources } = await import("#core/cssResolver.ts");

            expect(await getTemplateSources("Vendor/theme-a")).not.toContain(missing);
        });

        test("a theme can opt out of scanning it", async () => {
            await mockCmsDir(SCENARIOS);
            vi.doMock("#core/themeResolverSync.ts", () => ({
                __esModule: true,
                default: { getThemeConfig: vi.fn(async () => ({ scanCmsContent: false })) },
            }));
            const { getTemplateSources } = await import("#core/cssResolver.ts");

            expect(await getTemplateSources("Vendor/theme-a")).not.toContain(
                `@source "${SCENARIOS}"`,
            );
        });
    });
});

describe("cssResolver lazy contract loading", () => {
    beforeEach(() => {
        vi.resetModules();
    });

    test("does not read the contract at import time", async () => {
        const mockConfig = createMockConfigResolver("a").default;
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: mockConfig,
        }));

        const { getTemplateSources } = await import("#core/cssResolver.ts");

        expect(mockConfig.getMagentoConfig).not.toHaveBeenCalled();

        await getTemplateSources("Vendor/theme-a");

        expect(mockConfig.getModulesConfigArray).toHaveBeenCalled();
    });
});

describe("cssResolver @source deduplication", () => {
    beforeEach(() => {
        vi.resetModules();
    });

    test("omits duplicate @source lines and files already covered by a theme root @source", async () => {
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver("a").default,
        }));
        const themeComponent = abs(
            "app/design/frontend/Vendor/theme-a/web/components/ComponentA.vue",
        );
        const themeModuleOverride = abs(
            "app/design/frontend/Vendor/theme-c/Vendor_ModuleNameB/web/components/ComponentA.vue",
        );
        const moduleComponent = abs(
            "app/code/Vendor/ModuleNameC/view/frontend/web/components/ComponentA.vue",
        );
        const siblingPrefixComponent = abs(
            "app/design/frontend/Vendor/theme-a-extra/web/components/Other.vue",
        );
        const actualModuleResolver = await vi.importActual("#core/moduleResolver.ts");
        vi.doMock("#core/moduleResolver.ts", () => ({
            ...actualModuleResolver,
            getAllJsVueFilesWithInheritanceCached: vi.fn(async () => ({
                "Theme/components/ComponentA": themeComponent,
                "Vendor_ModuleNameB/components/ComponentA": themeModuleOverride,
                "Vendor_ModuleNameC/components/ComponentA": moduleComponent,
                "Vendor_ModuleNameC/components/Duplicate": moduleComponent,
                "Vendor_ModuleNameC/components/Sibling": siblingPrefixComponent,
            })),
        }));

        const getCssImports = (await import("#core/cssResolver.ts")).default;
        const out = await getCssImports("Vendor/theme-c");
        const sourceLines = out.split("\n").filter((line) => line.startsWith("@source "));

        expect(new Set(sourceLines).size).toBe(sourceLines.length);
        expect(sourceLines).not.toContain(`@source "${themeComponent}";`);
        expect(sourceLines).not.toContain(`@source "${themeModuleOverride}";`);
        expect(sourceLines).toContain(`@source "${moduleComponent}";`);
        expect(sourceLines).toContain(`@source "${siblingPrefixComponent}";`);
        expect(sourceLines).toContain(`@source "${abs("app/design/frontend/Vendor/theme-a")}";`);
        expect(sourceLines).toContain(`@source "${abs("app/design/frontend/Vendor/theme-c")}";`);
    });

    test("deduplicates directory @source lines when CMS path matches an existing source", async () => {
        const themeADir = abs("app/design/frontend/Vendor/theme-a");
        const actualDefault = await vi.importActual("#config/default.ts");
        vi.doMock("#config/default.ts", () => ({
            ...actualDefault,
            CMS_CONTENT_DIR: themeADir,
        }));
        vi.doMock("#core/configResolver.ts", () => ({
            __esModule: true,
            default: createMockConfigResolver("a").default,
        }));

        const { getTemplateSources } = await import("#core/cssResolver.ts");
        const out = await getTemplateSources("Vendor/theme-a");
        const matches = out.split("\n").filter((line) => line === `@source "${themeADir}";`);

        expect(matches).toHaveLength(1);
    });
});
