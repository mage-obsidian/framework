// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";
import fs from "node:fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../../..");
const SCRATCH_DIR = path.join(REPO_ROOT, ".claude-tmp");
const fixturesDir = path.resolve(__dirname, "../fixtures/interceptors");
const fixture = (name) => path.join(fixturesDir, name);

const THEME = "Vendor/theme-test";
const TARGET = "Vendor_TargetModule::js/target.js";
const INTERCEPTOR = "Vendor_PluginModule::js/plugin.js";

function interceptorConfig(overrides = {}) {
    return {
        TestPlugin: {
            target: TARGET,
            interceptor: INTERCEPTOR,
            sortOrder: 10,
            ...overrides,
        },
    };
}

describe("generateInterceptors", () => {
    let service;
    let moduleResolverMock;

    function givenInterceptors(interceptors, files) {
        moduleResolverMock.getModuleConfigByThemeConfig.mockResolvedValue({ interceptors });
        moduleResolverMock.getAllJsVueFilesWithInheritanceCached.mockReturnValue(files);
    }

    function givenTarget(targetPath, interceptorPath, overrides = {}) {
        givenInterceptors(interceptorConfig(overrides), {
            "Vendor_TargetModule/js/target": targetPath,
            "Vendor_PluginModule/js/plugin": interceptorPath,
        });
    }

    beforeEach(async () => {
        vi.resetModules();

        moduleResolverMock = {
            getModuleConfigByThemeConfig: vi.fn(),
            getAllJsVueFilesWithInheritanceCached: vi.fn(),
            getAllJsVueFilesWithInheritance: vi.fn(),
        };

        vi.doMock("../../core/themeResolverSync.ts", () => ({
            default: { getThemeConfig: vi.fn().mockReturnValue({ src: "/path/to/theme" }) },
        }));
        vi.doMock("../../core/moduleResolver.ts", () => ({ default: moduleResolverMock }));
        vi.doMock("../../core/configResolver.ts", () => ({
            default: {
                resolveLibRealPath: vi.fn().mockReturnValue("/mocked/path/to/interceptorManager"),
            },
        }));

        service = (await import("../../core/generateInterceptors.ts")).default;
    });

    test("generates a module that wraps only the intercepted exports", async () => {
        const targetPath = fixture("targetModule.js");
        const pluginPath = fixture("pluginModule.js");
        givenTarget(targetPath, pluginPath);

        const result = await service.generateInterceptors(THEME);

        const data = result[TARGET];
        expect(data.targetPath).toBe(targetPath);
        expect(data.interceptors).toHaveLength(1);
        expect(data.interceptors[0].name).toBe("TestPlugin");

        const original = JSON.stringify(`${targetPath}?originalIntercepted`);
        expect(data.source).toContain(`import * as originalModule from ${original};`);
        expect(data.source).toContain(`export * from ${original};`);
        expect(data.source).toContain(
            `import * as interceptor_0 from ${JSON.stringify(pluginPath)};`,
        );
        expect(data.source).toContain(
            `interceptorManager.addInterceptor("${TARGET}::targetFunction", "TestPlugin", "before", interceptor_0.beforeTargetFunction, 10);`,
        );
        expect(data.source).toContain(
            `interceptorManager.addInterceptor("${TARGET}::anotherFunction", "TestPlugin", "after", interceptor_0.afterAnotherFunction, 10);`,
        );
        expect(data.source).toContain(
            `interceptorManager.addInterceptor("${TARGET}::default", "TestPlugin", "before", interceptor_0.beforeDefault, 10);`,
        );
        expect(data.source).toContain("export const targetFunction = proxy.targetFunction;");
        expect(data.source).toContain("export const anotherFunction = proxy.anotherFunction;");
        expect(data.source).toContain("export default proxy.default;");
        expect(data.source).not.toContain("export { default }");
    });

    test("forwards the original default export when it is not intercepted", async () => {
        const targetPath = fixture("targetModule.js");
        givenTarget(targetPath, fixture("pluginNamedOnly.js"));

        const { source } = (await service.generateInterceptors(THEME))[TARGET];

        expect(source).toContain(
            `export { default } from ${JSON.stringify(`${targetPath}?originalIntercepted`)};`,
        );
        expect(source).not.toContain("proxy.default");
    });

    test("reads the target exports without executing browser code or resolving aliases", async () => {
        givenTarget(fixture("browserOnlyTarget.js"), fixture("pluginForTrack.js"));

        const { source } = (await service.generateInterceptors(THEME))[TARGET];

        expect(source).toContain("export const track = proxy.track;");
    });

    test("fails the build when the target does not export the intercepted method", async () => {
        givenTarget(fixture("emptyTarget.js"), fixture("pluginModule.js"));

        await expect(service.generateInterceptors(THEME)).rejects.toThrow(
            /\[mage-obsidian:interceptors\] Interceptor "TestPlugin" .* exports "beforeTargetFunction", but Vendor_TargetModule::js\/target\.js does not export "targetFunction"/,
        );
    });

    test("fails the build when a default interceptor targets a module without a default export", async () => {
        givenTarget(fixture("browserOnlyTarget.js"), fixture("pluginForDefault.js"));

        await expect(service.generateInterceptors(THEME)).rejects.toThrow(
            /does not export "default"/,
        );
    });

    test("explains that star re-exports cannot be checked statically", async () => {
        givenTarget(fixture("starTarget.js"), fixture("pluginModule.js"));

        await expect(service.generateInterceptors(THEME)).rejects.toThrow(
            /"export \* from" re-exports cannot be checked statically/,
        );
    });

    test("fails the build when the target is a Vue component", async () => {
        givenTarget("/theme/Vendor_TargetModule/web/js/target.vue", fixture("pluginModule.js"));

        await expect(service.generateInterceptors(THEME)).rejects.toThrow(
            /Interceptor "TestPlugin" targets Vendor_TargetModule::js\/target\.js, a Vue single-file component/,
        );
    });

    test("fails the build when the interceptor is a Vue component", async () => {
        givenTarget(fixture("targetModule.js"), "/theme/Vendor_PluginModule/web/js/plugin.vue");

        await expect(service.generateInterceptors(THEME)).rejects.toThrow(
            /Interceptor "TestPlugin" points to Vendor_PluginModule::js\/plugin\.js, a Vue single-file component/,
        );
    });

    test.each(["@/js/target.js", "vue", "./js/target.js", "Vendor_TargetModule::"])(
        "fails the build when the target %s is not a Vendor_Module::path identifier",
        async (target) => {
            givenInterceptors(interceptorConfig({ target }), {
                "Vendor_PluginModule/js/plugin": fixture("pluginModule.js"),
            });

            await expect(service.generateInterceptors(THEME)).rejects.toThrow(
                new RegExp(
                    `Interceptor "TestPlugin" targets "${target.replace(/[./]/g, "\\$&")}".*Vendor_Module::path`,
                ),
            );
        },
    );

    test("fails the build when the interceptor is not a Vendor_Module::path identifier", async () => {
        givenInterceptors(interceptorConfig({ interceptor: "@/js/plugin.js" }), {
            "Vendor_TargetModule/js/target": fixture("targetModule.js"),
        });

        await expect(service.generateInterceptors(THEME)).rejects.toThrow(
            /Interceptor "TestPlugin" points to "@\/js\/plugin\.js".*Vendor_Module::path/,
        );
    });

    test("skips a target that is not in the file map", async () => {
        givenInterceptors(interceptorConfig(), {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        expect(await service.generateInterceptors(THEME)).toEqual({});
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("Target module not found"));

        warn.mockRestore();
    });

    test("registerInterceptors names each interceptor after its key and keeps sortOrder 0 first", async () => {
        givenInterceptors(
            {
                Default: { target: TARGET, interceptor: INTERCEPTOR },
                First: { target: TARGET, interceptor: INTERCEPTOR, sortOrder: 0 },
                Inactive: { target: TARGET, interceptor: INTERCEPTOR, active: false },
            },
            {},
        );

        const registered = await service.registerInterceptors(THEME);

        expect(registered[TARGET].map((plugin) => plugin.name)).toEqual(["First", "Default"]);
    });

    test("invalidateTheme makes the next generation read the config again", async () => {
        givenTarget(fixture("targetModule.js"), fixture("pluginModule.js"));
        moduleResolverMock.getModuleConfigByThemeConfig.mockResolvedValue({ interceptors: {} });

        expect(await service.generateInterceptors(THEME)).toEqual({});

        moduleResolverMock.getModuleConfigByThemeConfig.mockResolvedValue({
            interceptors: interceptorConfig(),
        });
        service.invalidateTheme(THEME);

        expect((await service.generateInterceptors(THEME))[TARGET]).toBeDefined();
    });

    test("supports multi-declarator exports including TypeScript type annotations", async () => {
        fs.mkdirSync(SCRATCH_DIR, { recursive: true });
        const dir = fs.mkdtempSync(path.join(SCRATCH_DIR, "interceptors-multi-"));
        try {
            const targetPath = path.join(dir, "multiTarget.ts");
            const pluginPath = path.join(dir, "multiPlugin.ts");
            fs.writeFileSync(
                targetPath,
                [
                    "export const a: (x: number) => number = (x) => x + 1, b = (y: number) => y * 2;",
                    "export let first = () => 'one', second: () => string = () => 'two';",
                ].join("\n"),
            );
            fs.writeFileSync(
                pluginPath,
                [
                    "export const beforeA = (x: number) => [x];",
                    "export const afterB = (_res: number) => 42;",
                    "export const afterSecond = (res: string) => `${res}!`;",
                ].join("\n"),
            );

            givenTarget(targetPath, pluginPath);
            const { source } = (await service.generateInterceptors(THEME))[TARGET];

            expect(source).toContain("export const a = proxy.a;");
            expect(source).toContain("export const b = proxy.b;");
            expect(source).toContain("export const second = proxy.second;");
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("wraps runtime values and excludes type-only specifiers in mixed export { calc, type Foo }", async () => {
        fs.mkdirSync(SCRATCH_DIR, { recursive: true });
        const dir = fs.mkdtempSync(path.join(SCRATCH_DIR, "interceptors-mixed-type-"));
        try {
            const targetPath = path.join(dir, "mixedTarget.ts");
            const validPluginPath = path.join(dir, "validPlugin.ts");
            const invalidPluginPath = path.join(dir, "invalidPlugin.ts");

            fs.writeFileSync(
                targetPath,
                [
                    "type Foo = { total: number };",
                    "type Bar = string;",
                    "const calc = (n: number): number => n * 2;",
                    "const run = () => true;",
                    "export { calc, type Foo, type Bar as RenamedBar, run as execute };",
                ].join("\n"),
            );
            fs.writeFileSync(
                validPluginPath,
                [
                    "export const afterCalc = (res: number) => res + 1;",
                    "export const beforeExecute = () => [];",
                ].join("\n"),
            );
            fs.writeFileSync(invalidPluginPath, "export const afterFoo = (x: unknown) => x;\n");

            givenTarget(targetPath, validPluginPath);
            const { source } = (await service.generateInterceptors(THEME))[TARGET];

            expect(source).toContain("export const calc = proxy.calc;");
            expect(source).toContain("export const execute = proxy.execute;");
            expect(source).not.toContain("proxy.Foo");
            expect(source).not.toContain("proxy.type");
            expect(source).not.toContain("proxy.RenamedBar");

            service.invalidateTheme(THEME);
            givenTarget(targetPath, invalidPluginPath);
            await expect(service.generateInterceptors(THEME)).rejects.toThrow(
                /does not export "foo"/,
            );
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
