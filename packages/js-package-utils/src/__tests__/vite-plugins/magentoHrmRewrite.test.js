// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";

function fakeServer() {
    const handlers = [];
    return {
        middlewares: { use: (fn) => handlers.push(fn) },
        run(url) {
            const req = { url };
            const res = {
                headers: {},
                setHeader(k, v) {
                    this.headers[k] = v;
                },
            };
            let nextCalls = 0;
            handlers[0](req, res, () => nextCalls++);
            return { req, res, nextCalls };
        },
    };
}

describe("handle-magento-routes-middleware", () => {
    beforeEach(() => {
        vi.resetModules();
    });

    async function withComponents(getComponents) {
        vi.doMock("#core/moduleResolver.ts", () => ({
            __esModule: true,
            default: { getAllJsVueFilesWithInheritanceCached: vi.fn(getComponents) },
        }));
        const { default: factory } = await import("#vite/magentoHrmRewrite.ts");
        const plugin = factory();
        const server = fakeServer();
        plugin.configureServer(server);
        return server;
    }

    test("rewrites a known component to its file on disk", async () => {
        const server = await withComponents(() => ({
            "Vendor_Module/js/known": "/abs/js/known.js",
        }));

        const { req } = server.run("/Vendor_Module/js/known.js");

        expect(req.url).toBe("/@fs/abs/js/known.js");
    });

    test("passes an unknown url through untouched", async () => {
        const server = await withComponents(() => ({}));

        const { req, nextCalls } = server.run("/nothing/here.js");

        expect(req.url).toBe("/nothing/here.js");
        expect(nextCalls).toBe(1);
    });

    test("serves a component registered after the server was configured", async () => {
        let components = { "Vendor_Module/js/known": "/abs/js/known.js" };
        const server = await withComponents(() => components);

        components = { ...components, "Vendor_Module/js/fresh": "/abs/js/fresh.js" };
        const { req } = server.run("/Vendor_Module/js/fresh.js");

        expect(req.url).toBe("/@fs/abs/js/fresh.js");
    });

    test("labels a lib stylesheet with its mime type", async () => {
        const server = await withComponents(() => ({ "lib/x": "/abs/lib/x.css" }));

        const { res } = server.run("/lib/x.css");

        expect(res.headers["Content-Type"]).toBe("text/css");
    });

    test("does not collide when one component name is a prefix of another", async () => {
        const server = await withComponents(() => ({
            "Vendor_Module/js/cart": "/abs/js/cart.js",
            "Vendor_Module/js/cart-item": "/abs/js/cart-item.js",
        }));

        expect(server.run("/Vendor_Module/js/cart-item.js").req.url).toBe(
            "/@fs/abs/js/cart-item.js",
        );
        expect(server.run("/Vendor_Module/js/cart.js").req.url).toBe("/@fs/abs/js/cart.js");
    });

    test("does not match a prefix key when the longer sibling is absent", async () => {
        const server = await withComponents(() => ({
            "Vendor_Module/js/cart": "/abs/js/cart.js",
        }));

        const { req } = server.run("/Vendor_Module/js/cart-item.js");

        expect(req.url).toBe("/Vendor_Module/js/cart-item.js");
    });

    test("enforces path segment boundaries and ignores nested paths", async () => {
        const server = await withComponents(() => ({
            "Vendor_Module/js/cart": "/abs/js/cart.js",
        }));

        expect(server.run("/OtherVendor_Module/js/cart.js").req.url).toBe(
            "/OtherVendor_Module/js/cart.js",
        );
        expect(server.run("/Vendor_Module/js/cart/sub.js").req.url).toBe(
            "/Vendor_Module/js/cart/sub.js",
        );
    });

    test("matches prefixed static urls and preserves query parameters", async () => {
        const server = await withComponents(() => ({
            "Vendor_Module/js/cart": "/abs/js/cart.js",
            "Vendor_Module/js/cart-item": "/abs/js/cart-item.js",
        }));

        const { req } = server.run(
            "/static/version1/frontend/Vendor/theme/en_US/vite_generated/Vendor_Module/js/cart-item.js?import&t=42",
        );

        expect(req.url).toBe("/@fs/abs/js/cart-item.js?import&t=42");
    });

    test("distinguishes lib/vue from lib/vue-router", async () => {
        const server = await withComponents(() => ({
            "lib/vue": ".precompiled/Vendor/theme/precompiled.js",
            "lib/vue-router": "/abs/node_modules/vue-router/dist/vue-router.mjs",
        }));

        expect(server.run("/lib/vue-router.js").req.url).toBe(
            "/@fs/abs/node_modules/vue-router/dist/vue-router.mjs",
        );
        expect(server.run("/lib/vue.js").req.url).toBe("/.precompiled/Vendor/theme/precompiled.js");
    });
});
