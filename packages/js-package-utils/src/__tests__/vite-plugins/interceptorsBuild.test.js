// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { build, createServer } from "vite";
import createMockConfigResolver from "../__mocks__/configResolver.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCENARIOS_ROOT = path.resolve(__dirname, "../magento_scenarios");
const MANAGER_PATH = path.resolve(__dirname, "../../runtime/interceptorManager.ts");
const TARGET_WEB = path.join(SCENARIOS_ROOT, "app/code/Vendor/InterceptorTarget/view/frontend/web");
const PRICING_PATH = path.join(TARGET_WEB, "js/pricing.js");
const CONSUMER_PATH = path.join(TARGET_WEB, "js/consumer.js");
const THEME = "Vendor/theme-interceptors";

const EXPECTED = {
    format: "early(late($10|before:early|before:late))|after:early|after:late",
    label: "label:sale|after:early|after:late",
    untouched: "untouched:x",
};

async function loadPluginChain() {
    vi.resetModules();
    const mockConfig = createMockConfigResolver("interceptors");
    mockConfig.default.resolveLibRealPath = vi.fn(() => MANAGER_PATH);
    vi.doMock("../../core/configResolver.ts", () => mockConfig);
    vi.doMock("../../core/preCompileMagentoFiles.ts", () => ({
        default: vi.fn(() => Promise.resolve()),
    }));

    const actual = (await import("../../core/moduleResolver.ts")).default;
    const files = await actual.getAllJsVueFilesWithInheritance(THEME);
    vi.doMock("../../core/moduleResolver.ts", () => {
        const resolver = { ...actual, getAllJsVueFilesWithInheritanceCached: () => files };
        return { ...resolver, default: resolver };
    });

    const { getResolverPlugins } = await import("../../vite/sharedPlugins.ts");
    return { files, plugins: getResolverPlugins({ themeName: THEME }) };
}

describe("interceptors in a real Vite build", () => {
    let outDir;

    beforeAll(() => {
        outDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-obsidian-interceptors-"));
    });

    afterAll(() => {
        fs.rmSync(outDir, { recursive: true, force: true });
    });

    test("runs before/around/after by sortOrder on every entry that reaches the target", async () => {
        const { files, plugins } = await loadPluginChain();

        await build({
            configFile: false,
            root: SCENARIOS_ROOT,
            logLevel: "silent",
            plugins,
            build: {
                outDir,
                emptyOutDir: true,
                minify: false,
                rollupOptions: {
                    input: files,
                    output: { format: "es", entryFileNames: "[name].js" },
                    preserveEntrySignatures: "strict",
                },
            },
        });

        const consumer = await import(
            pathToFileURL(path.join(outDir, "Vendor_InterceptorTarget/js/consumer.js")).href
        );
        expect(await consumer.run()).toEqual(EXPECTED);

        const pricing = await import(
            pathToFileURL(path.join(outDir, "Vendor_InterceptorTarget/js/pricing.js")).href
        );
        expect(await pricing.format("10")).toBe(EXPECTED.format);
        expect(await pricing.default("sale")).toBe(EXPECTED.label);
        expect(pricing.untouched("x")).toBe(EXPECTED.untouched);
    });
});

describe("interceptors in the Vite dev server", () => {
    let server;

    afterEach(async () => {
        await server?.close();
        server = undefined;
    });

    async function startServer() {
        const { plugins } = await loadPluginChain();
        server = await createServer({
            configFile: false,
            root: SCENARIOS_ROOT,
            logLevel: "silent",
            plugins,
            appType: "custom",
            optimizeDeps: { noDiscovery: true, include: [] },
            server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        });
        return server;
    }

    test("serves the intercepted module to importers", async () => {
        await startServer();

        const consumer = await server.ssrLoadModule(CONSUMER_PATH);

        expect(await consumer.run()).toEqual(EXPECTED);
    });

    test("serves the original source behind the intercepted module", async () => {
        await startServer();

        const intercepted = await server.transformRequest(`/@fs${PRICING_PATH}`);
        expect(intercepted.code).toContain("interceptorManager.addInterceptor");

        const originalUrl = intercepted.code.match(
            /["']([^"']*pricing\.js\?originalIntercepted)["']/,
        )[1];
        const original = await server.transformRequest(originalUrl);

        expect(original.code).toContain("function format(value)");
        expect(original.code).not.toContain("addInterceptor");
    });
});
