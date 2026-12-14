// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bool, int, list, map, num, shape, strictShape, text } from "../../runtime/payload.ts";

describe("strictShape", () => {
    const decodeItem = strictShape({
        id: int(0),
        code: text(""),
        active: bool(false),
        price: num(0),
    });

    it("decodes declared keys and strips undeclared keys", () => {
        const result = decodeItem({
            id: "42",
            code: "USD",
            active: "1",
            price: "19.95",
            extra: "dropped",
            nested: { secret: true },
        });

        expect(result).toEqual({
            id: 42,
            code: "USD",
            active: true,
            price: 19.95,
        });
        expect(Object.keys(result ?? {}).sort()).toEqual(["active", "code", "id", "price"]);
    });

    it("applies fallbacks for missing or invalid fields without reading Object.prototype", () => {
        const decode = strictShape({
            toString: text("fallback"),
            valueOf: int(7),
        });

        expect(decode({})).toEqual({
            toString: "fallback",
            valueOf: 7,
        });
    });

    it("strips __proto__ without polluting the returned object prototype", () => {
        const result = decodeItem(
            JSON.parse('{"__proto__": {"polluted": true}, "id": 3, "code": "EUR"}'),
        );

        expect(result).not.toBeNull();
        expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
        expect((result as Record<string, unknown>).polluted).toBeUndefined();
        expect(result).toEqual({
            id: 3,
            code: "EUR",
            active: false,
            price: 0,
        });
    });

    it("accepts Object.create(null) plain records", () => {
        const record = Object.assign(Object.create(null) as Record<string, unknown>, {
            id: 9,
            code: "GBP",
            undeclared: true,
        });

        expect(decodeItem(record)).toEqual({
            id: 9,
            code: "GBP",
            active: false,
            price: 0,
        });
    });

    it("supports nested strictShape, list, map, and shape compositions", () => {
        const decodeEnvelope = strictShape({
            tags: list(strictShape({ label: text("") })),
            labels: map(text("")),
            open: shape({ id: int(0) }),
        });

        expect(
            decodeEnvelope({
                tags: [{ label: "sale", extra: 1 }, "invalid"],
                labels: { a: "Alpha", b: 2 },
                open: { id: "5", kept: "yes" },
                dropped: true,
            }),
        ).toEqual({
            tags: [{ label: "sale" }],
            labels: { a: "Alpha", b: "2" },
            open: { id: 5, kept: "yes" },
        });
    });

    it("returns null on non-plain or hostile inputs without throwing", () => {
        class CustomBox {
            id = 1;
        }
        const throwingGetter = {};
        Object.defineProperty(throwingGetter, "id", {
            get() {
                throw new Error("getter failed");
            },
        });
        const throwingProto = new Proxy(
            {},
            {
                getPrototypeOf() {
                    throw new Error("proto trap failed");
                },
            },
        );

        const invalidInputs: unknown[] = [
            null,
            undefined,
            false,
            true,
            0,
            42,
            NaN,
            "",
            "{}",
            [],
            [{ id: 1 }],
            () => ({}),
            Symbol("x"),
            10n,
            new Date(0),
            /abc/,
            new Map(),
            new Set(),
            new CustomBox(),
            throwingGetter,
            throwingProto,
        ];

        for (const input of invalidInputs) {
            expect(() => decodeItem(input)).not.toThrow();
            expect(decodeItem(input)).toBeNull();
        }
    });

    it("stays identical to module-modern-frontend payload.ts", () => {
        const runtimeSource = readFileSync(
            fileURLToPath(new URL("../../runtime/payload.ts", import.meta.url)),
            "utf8",
        );
        const frontendSource = readFileSync(
            fileURLToPath(
                new URL(
                    "../../../../module-modern-frontend/src/view/frontend/web/js/payload.ts",
                    import.meta.url,
                ),
            ),
            "utf8",
        );

        expect(runtimeSource).toBe(frontendSource);
    });
});
