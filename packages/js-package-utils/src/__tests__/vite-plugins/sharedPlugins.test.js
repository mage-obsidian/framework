// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const SCRATCH_DIR = path.join(REPO_ROOT, ".claude-tmp");

// Mock only the direct leaf dependencies so the heavy precompile graph never
// loads; the real inherit resolvers are kept so we assert their actual names
// and resolveId order.
function mockLeafDeps(configOverrides = {}) {
    const cached = vi.fn(() => ({}));
    vi.doMock("../../core/moduleResolver.ts", () => ({
        default: { getAllJsVueFilesWithInheritanceCached: cached },
        getAllJsVueFilesWithInheritanceCached: cached,
    }));
    const configDefault = {
        getMagentoConfig: vi.fn(() => ({ ALLOWED_EXTENSIONS: [".js", ".vue"] })),
        getModulesConfigArray: vi.fn(() => []),
        getThemesConfigArray: vi.fn(() => []),
        ...configOverrides,
    };
    vi.doMock("../../core/configResolver.ts", () => ({
        default: configDefault,
    }));
}

describe("sharedPlugins", () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
    });

    test("getResolverPlugins returns the framework resolution chain in order", async () => {
        mockLeafDeps();
        vi.doMock("../../core/preCompileMagentoFiles.ts", () => ({
            default: vi.fn(() => Promise.resolve()),
        }));

        const { getResolverPlugins } = await import("../../vite/sharedPlugins.ts");
        const plugins = getResolverPlugins();

        expect(plugins.map((p) => p.name)).toEqual([
            "mage-obsidian:interceptors",
            "inherit-resolver",
            "inherit-assets-resolver",
            "mage-obsidian:island-components",
            "default-node-resolver",
            "unresolved-module-guard",
        ]);
        // The `::` resolvers must run before the node-package fallback.
        expect(plugins[0].resolveId.order).toBe("pre");
        expect(plugins[1].resolveId.order).toBe("pre");
        expect(plugins[2].resolveId.order).toBe("pre");
        expect(plugins[4].resolveId.order).toBe("post");
        // The fail-loud guard runs last so it only sees genuinely unresolved ids.
        expect(plugins[5].resolveId.order).toBe("post");
    });

    test("ensurePrecompiled delegates to preCompileMagentoFiles", async () => {
        mockLeafDeps();
        const mockPre = vi.fn(() => Promise.resolve());
        vi.doMock("../../core/preCompileMagentoFiles.ts", () => ({
            default: mockPre,
        }));

        const { ensurePrecompiled } = await import("../../vite/sharedPlugins.ts");
        await ensurePrecompiled("Vendor/theme-test");

        expect(mockPre).toHaveBeenCalledWith("Vendor/theme-test");
    });

    describe("dev server file access", () => {
        let magentoRoot;
        let harnessDir;
        let realNodeModules;

        beforeEach(() => {
            mkdirSync(SCRATCH_DIR, { recursive: true });
            magentoRoot = realpathSync(mkdtempSync(path.join(SCRATCH_DIR, "fs-allow-")));
            harnessDir = path.join(magentoRoot, "vite");
            realNodeModules = path.join(magentoRoot, "shared-node-modules");
            mkdirSync(harnessDir);
            mkdirSync(realNodeModules);
            symlinkSync(realNodeModules, path.join(harnessDir, "node_modules"));
        });

        afterEach(() => {
            rmSync(magentoRoot, { recursive: true, force: true });
        });

        const mockContract = (modules, themes) =>
            mockLeafDeps({
                getModulesConfigArray: vi.fn(() => modules),
                getThemesConfigArray: vi.fn(() => themes),
                getOutputDirFromTheme: vi.fn((src) => path.join(src, "web/generated")),
            });

        const loadFsLists = async () => {
            const { getFsAllowList, getFsDenyList } = await import("../../vite/sharedPlugins.ts");
            return {
                allow: getFsAllowList(harnessDir, magentoRoot),
                deny: getFsDenyList(magentoRoot),
            };
        };

        const resolveServer = async ({ allow, deny }) => {
            const { resolveConfig } = await import("vite");
            return resolveConfig(
                {
                    root: harnessDir,
                    configFile: false,
                    logLevel: "silent",
                    server: { fs: { allow, deny } },
                },
                "serve",
            );
        };

        test("getFsAllowList confines modules to realpath-resolved view/frontend/web and never exposes module root or Magento root", async () => {
            const outsideRepo = realpathSync(mkdtempSync(path.join(SCRATCH_DIR, "fs-outside-")));
            try {
                const realModRoot = path.join(outsideRepo, "module-src");
                const realModWeb = path.join(realModRoot, "view/frontend/web");
                mkdirSync(realModWeb, { recursive: true });
                mkdirSync(path.join(realModRoot, "etc"), { recursive: true });

                const symlinkModRoot = path.join(magentoRoot, "app/code/Vendor/Module");
                mkdirSync(path.dirname(symlinkModRoot), { recursive: true });
                symlinkSync(realModRoot, symlinkModRoot);

                const themeSrc = path.join(magentoRoot, "app/design/frontend/Vendor/theme");
                const themeGenerated = path.join(themeSrc, "web/generated");
                const precompiledDir = path.join(harnessDir, ".precompiled");
                mkdirSync(themeGenerated, { recursive: true });
                mkdirSync(precompiledDir, { recursive: true });

                mockContract(
                    [["Vendor_Module", { src: symlinkModRoot }]],
                    [["Vendor/theme", { src: themeSrc }]],
                );

                const { allow } = await loadFsLists();

                expect(allow).toContain(realpathSync(realModWeb));
                expect(allow).not.toContain(realModRoot);
                expect(allow).not.toContain(symlinkModRoot);
                expect(allow).toContain(realpathSync(themeSrc));
                expect(allow).toContain(realpathSync(harnessDir));
                expect(allow).toContain(realpathSync(realNodeModules));
                expect(allow).toContain(realpathSync(precompiledDir));
                expect(allow).toContain(realpathSync(themeGenerated));
                expect(allow).not.toContain(magentoRoot);
            } finally {
                rmSync(outsideRepo, { recursive: true, force: true });
            }
        });

        test("getFsAllowList drops entries without a src and any src or symlink that would expose the Magento root", async () => {
            const evilMod = path.join(magentoRoot, "app/code/Vendor/Evil");
            mkdirSync(path.join(evilMod, "view/frontend"), { recursive: true });
            symlinkSync(magentoRoot, path.join(evilMod, "view/frontend/web"));

            mockContract(
                [
                    ["A", { src: magentoRoot }],
                    ["B", {}],
                    ["C", { src: path.dirname(magentoRoot) }],
                    ["Evil", { src: evilMod }],
                ],
                [],
            );

            const { allow } = await loadFsLists();

            expect(allow).not.toContain(magentoRoot);
            expect(allow).not.toContain(path.dirname(magentoRoot));
            expect(allow).toEqual([realpathSync(harnessDir), realpathSync(realNodeModules)]);
        });

        test("the dev server refuses Magento files outside the contract sources", async () => {
            mockContract([], []);
            const { isFileLoadingAllowed } = await import("vite");
            const config = await resolveServer(await loadFsLists());

            expect(isFileLoadingAllowed(config, `${magentoRoot}/app/etc/env.php`)).toBe(false);
            expect(isFileLoadingAllowed(config, `${magentoRoot}/composer.json`)).toBe(false);
            expect(
                isFileLoadingAllowed(config, `${magentoRoot}/app/code/Vendor/Other/etc/di.xml`),
            ).toBe(false);
        });

        test("the dev server serves module view/frontend/web, the harness and node_modules while blocking module PHP and etc XML", async () => {
            const moduleSrc = path.join(magentoRoot, "app/code/Vendor/Module");
            mkdirSync(path.join(moduleSrc, "view/frontend/web/js"), { recursive: true });
            mkdirSync(path.join(moduleSrc, "etc"), { recursive: true });
            mkdirSync(path.join(moduleSrc, "Model"), { recursive: true });
            mockContract([["Vendor_Module", { src: moduleSrc }]], []);
            const { isFileLoadingAllowed } = await import("vite");
            const config = await resolveServer(await loadFsLists());

            expect(isFileLoadingAllowed(config, `${moduleSrc}/view/frontend/web/js/app.js`)).toBe(
                true,
            );
            expect(isFileLoadingAllowed(config, `${moduleSrc}/etc/module.xml`)).toBe(false);
            expect(isFileLoadingAllowed(config, `${moduleSrc}/Model/Secret.php`)).toBe(false);
            expect(
                isFileLoadingAllowed(config, `${harnessDir}/.precompiled/theme/precompiled.js`),
            ).toBe(true);
            expect(isFileLoadingAllowed(config, `${realNodeModules}/vue/index.js`)).toBe(true);
        });

        test.each([
            "app/etc/env.php",
            "app/etc/config.php",
            "auth.json",
            "vite/.env",
            "vite/.env.local",
            "var/log/system.log",
            "pub/media/customer/a/b/id.pdf",
            "app/code/Vendor/Module/dump.sql",
            "app/code/Vendor/Module/backup.tar.gz",
            "app/code/Vendor/Module/.git/config",
            "app/code/Vendor/Module/auth.json",
        ])("getFsDenyList blocks %s even inside an allowed directory", async (file) => {
            mockContract([], []);
            const { isFileLoadingAllowed } = await import("vite");
            const lists = await loadFsLists();
            const config = await resolveServer({ ...lists, allow: [magentoRoot] });

            expect(isFileLoadingAllowed(config, `${magentoRoot}/${file}`)).toBe(false);
        });

        test("getFsDenyList anchors the Magento folders to the Magento root", async () => {
            mockContract([], []);
            const { isFileLoadingAllowed } = await import("vite");
            const lists = await loadFsLists();
            const config = await resolveServer({ ...lists, allow: [magentoRoot] });

            expect(
                isFileLoadingAllowed(
                    config,
                    `${magentoRoot}/app/code/Vendor/Module/etc/module.xml`,
                ),
            ).toBe(true);
            expect(
                isFileLoadingAllowed(
                    config,
                    `${magentoRoot}/app/code/Vendor/Var/view/frontend/web/js/var/x.js`,
                ),
            ).toBe(true);
        });

        test("getFsDenyList escapes glob characters in the Magento root", async () => {
            const { getFsDenyList } = await import("../../vite/sharedPlugins.ts");

            expect(getFsDenyList("/srv/shop (1)/[a]")[0]).toBe(
                "/srv/shop \\(1\\)/\\[a\\]/app/etc/**",
            );
        });
    });

    describe("getThemeCacheDir", () => {
        test("gives every theme its own cache, so Vite's build lock never sees two themes as one project", async () => {
            const { getThemeCacheDir } = await import("../../vite/sharedPlugins.ts");

            expect(getThemeCacheDir("MageObsidian/default", "/srv/shop/vite")).toBe(
                "/srv/shop/vite/node_modules/.vite/MageObsidian_default",
            );
            expect(getThemeCacheDir("MageObsidian/theme-base", "/srv/shop/vite")).toBe(
                "/srv/shop/vite/node_modules/.vite/MageObsidian_theme-base",
            );
        });

        test("keeps a theme name with path segments inside the cache folder", async () => {
            const { getThemeCacheDir } = await import("../../vite/sharedPlugins.ts");

            expect(getThemeCacheDir("../../Evil/theme", "/srv/shop/vite")).toBe(
                "/srv/shop/vite/node_modules/.vite/______Evil_theme",
            );
        });

        test("refuses an empty theme name", async () => {
            const { getThemeCacheDir } = await import("../../vite/sharedPlugins.ts");

            expect(() => getThemeCacheDir(" ", "/srv/shop/vite")).toThrow(/theme name is required/);
        });

        test("vite.config.js passes import.meta.dirname to getThemeCacheDir", () => {
            const viteConfigPath = path.join(
                REPO_ROOT,
                "packages/component-modern-frontend/vite/vite.config.js",
            );
            const content = readFileSync(viteConfigPath, "utf8");

            expect(content).toContain("getThemeCacheDir(CURRENT_THEME, import.meta.dirname)");
        });
    });
});
