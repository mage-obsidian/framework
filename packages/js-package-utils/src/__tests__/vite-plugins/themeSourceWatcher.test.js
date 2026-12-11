// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";

const THEME = "Vendor/theme-a";

function fakeServer() {
    const listeners = { add: [], unlink: [], change: [] };
    return {
        added: [],
        listeners,
        watcher: {
            add(dir) {
                this.added.push(dir);
            },
            on(event, fn) {
                listeners[event].push(fn);
            },
        },
        config: { logger: { info: vi.fn(), error: vi.fn() } },
        emit(event, file) {
            for (const fn of listeners[event]) fn(file);
        },
    };
}

describe("theme-source-watcher", () => {
    let mocks;

    beforeEach(async () => {
        vi.resetModules();
        vi.useFakeTimers();

        mocks = {
            invalidateTheme: vi.fn(),
            invalidateInterceptors: vi.fn(),
            invalidateThemeConfig: vi.fn(),
            precompileCss: vi.fn().mockResolvedValue(undefined),
            precompileJs: vi.fn().mockResolvedValue(undefined),
            precompileJsconfig: vi.fn().mockResolvedValue(undefined),
            precompileTsconfig: vi.fn().mockResolvedValue(undefined),
        };

        vi.doMock("#core/configResolver.ts", () => ({
            default: {
                getModulesConfigArray: () => [["Vendor_Module", { src: "/modules/vendor" }]],
                getMagentoConfig: () => ({
                    THEME_CONFIG_FILE: "theme.config.js",
                    themes: {
                        [THEME]: { src: "/themes/a", parent: "Vendor/theme-base" },
                        "Vendor/theme-base": { src: "/themes/base" },
                    },
                }),
            },
        }));
        vi.doMock("#core/moduleResolver.ts", () => ({
            default: { invalidateTheme: mocks.invalidateTheme },
        }));
        vi.doMock("#core/generateInterceptors.ts", () => ({
            default: { invalidateTheme: mocks.invalidateInterceptors },
        }));
        vi.doMock("#core/themeResolverSync.ts", () => ({
            default: { invalidateTheme: mocks.invalidateThemeConfig },
        }));
        vi.doMock("#core/preCompileFiles.ts", () => ({
            precompileCss: mocks.precompileCss,
            precompileJs: mocks.precompileJs,
            precompileJsconfig: mocks.precompileJsconfig,
            precompileTsconfig: mocks.precompileTsconfig,
        }));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    async function boot() {
        const { default: factory } = await import("#vite/themeSourceWatcher.ts");
        const plugin = factory(THEME);
        const server = fakeServer();
        server.watcher.added = server.added;
        plugin.configureServer(server);
        return { plugin, server };
    }

    test("only runs on the dev server", async () => {
        const { plugin } = await boot();

        expect(plugin.apply).toBe("serve");
    });

    test("watches every module web dir and the whole theme chain", async () => {
        const { server } = await boot();

        expect(server.added).toEqual(expect.arrayContaining(["/themes/a", "/themes/base"]));
    });

    test("ignores generated and precompiled files", async () => {
        const { server } = await boot();

        server.emit("add", "/themes/a/web/generated/js/built.js");
        server.emit("add", "/themes/a/web/generated/css/built.css");
        server.emit("add", "/themes/a/.precompiled/Vendor_theme-a/x.js");
        server.emit("add", "/themes/a/.precompiled/Vendor_theme-a/precompiled.css");
        await vi.runAllTimersAsync();

        expect(mocks.precompileJs).not.toHaveBeenCalled();
        expect(mocks.precompileCss).not.toHaveBeenCalled();
    });

    test("regenerates css alongside js when a js or vue source changes", async () => {
        const { server } = await boot();

        server.emit("add", "/modules/vendor/web/js/new-component.ts");
        await vi.runAllTimersAsync();

        expect(mocks.invalidateTheme).toHaveBeenCalledWith(THEME);
        expect(mocks.invalidateInterceptors).toHaveBeenCalledWith(THEME);
        expect(mocks.invalidateThemeConfig).toHaveBeenCalledWith(THEME);
        expect(mocks.precompileJs).toHaveBeenCalledWith(THEME);
        expect(mocks.precompileCss).toHaveBeenCalledWith(THEME);
    });

    test("regenerates css without rerunning js precompile when a stylesheet is added or removed", async () => {
        const { server } = await boot();

        server.emit("add", "/themes/a/Vendor_Module/web/css/module.extend.css");
        await vi.runAllTimersAsync();

        expect(mocks.precompileCss).toHaveBeenCalledWith(THEME);
        expect(mocks.precompileJs).not.toHaveBeenCalled();
    });

    test("invalidates theme config and regenerates css when theme.config.js changes", async () => {
        const { server } = await boot();

        server.emit("change", "/themes/a/web/theme.config.js");
        await vi.runAllTimersAsync();

        expect(mocks.invalidateThemeConfig).toHaveBeenCalledWith(THEME);
        expect(mocks.precompileCss).toHaveBeenCalledWith(THEME);
        expect(mocks.precompileJs).not.toHaveBeenCalled();
    });

    test("collapses a burst of events into one regeneration", async () => {
        const { server } = await boot();

        for (let i = 0; i < 5; i++) {
            server.emit("add", `/modules/vendor/web/js/burst-${i}.ts`);
        }
        await vi.runAllTimersAsync();

        expect(mocks.precompileJs).toHaveBeenCalledTimes(1);
        expect(mocks.precompileCss).toHaveBeenCalledTimes(1);
    });
});
