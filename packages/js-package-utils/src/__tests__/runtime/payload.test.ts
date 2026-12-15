// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as payload from "../../runtime/payload.ts";
import {
    bool,
    int,
    list,
    map,
    num,
    shape,
    strictShape,
    text,
    type Decoded,
    type Decoder,
    type Fields,
    type Shape,
} from "../../runtime/payload.ts";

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

describe("public API contract", () => {
    it("exposes exactly the documented decoder factories", () => {
        expect(Object.keys(payload).sort()).toEqual([
            "bool",
            "int",
            "list",
            "map",
            "num",
            "shape",
            "strictShape",
            "text",
        ]);
        for (const factory of Object.values(payload)) {
            expect(typeof factory).toBe("function");
        }
    });

    it("keeps every factory returning a decoder that never throws", () => {
        const decoders: Decoder<unknown>[] = [
            int(0),
            num(0),
            bool(false),
            text(""),
            list(text("")),
            map(int(0)),
            shape({ id: int(0) }),
            strictShape({ id: int(0) }),
        ];

        for (const decoder of decoders) {
            expect(typeof decoder).toBe("function");
            for (const input of [undefined, null, 0, "x", [], {}, Symbol("x")]) {
                expect(() => decoder(input)).not.toThrow();
            }
        }
    });

    it("types scalar decoders with their fallback", () => {
        expectTypeOf(int(0)).toEqualTypeOf<Decoder<number>>();
        expectTypeOf(int(null)).toEqualTypeOf<Decoder<number | null>>();
        expectTypeOf(num(0)).toEqualTypeOf<Decoder<number>>();
        expectTypeOf(bool(false)).toEqualTypeOf<Decoder<boolean>>();
        expectTypeOf(bool(null)).toEqualTypeOf<Decoder<boolean | null>>();
        expectTypeOf(text("")).toEqualTypeOf<Decoder<string>>();
        expectTypeOf(text(undefined)).toEqualTypeOf<Decoder<string | undefined>>();
    });

    it("types collection decoders without nullish members", () => {
        expectTypeOf(list(int(null))).toEqualTypeOf<Decoder<number[]>>();
        expectTypeOf(map(text(null))).toEqualTypeOf<Decoder<Record<string, string>>>();
    });

    it("types shape and strictShape through the exported helper types", () => {
        const fields = { id: int(0), code: text("") };

        expectTypeOf(fields).toExtend<Fields>();
        expectTypeOf(shape(fields)).toEqualTypeOf<Decoder<Shape<typeof fields> | null>>();
        expectTypeOf(strictShape(fields)).toEqualTypeOf<Decoder<Shape<typeof fields> | null>>();
        expectTypeOf<Shape<typeof fields>>().toEqualTypeOf<{ id: number; code: string }>();
        expectTypeOf<Decoded<Decoder<boolean>>>().toEqualTypeOf<boolean>();
        expectTypeOf<Decoded<string>>().toEqualTypeOf<never>();
    });
});
