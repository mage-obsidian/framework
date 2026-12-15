// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";
import { resolveConcurrency } from "#utils/buildConcurrency.ts";

describe("resolveConcurrency", () => {
    test("uses a valid override without warning", () => {
        const warn = vi.fn();
        expect(resolveConcurrency("3", 5, 16, warn)).toBe(3);
        expect(warn).not.toHaveBeenCalled();
    });

    test("never runs more builds than there are themes", () => {
        expect(resolveConcurrency("8", 2, 16)).toBe(2);
    });

    test("falls back to one less than the cores without an override and emits no warning", () => {
        const warn = vi.fn();
        expect(resolveConcurrency(undefined, 10, 4, warn)).toBe(3);
        expect(resolveConcurrency("", 10, 4, warn)).toBe(3);
        expect(warn).not.toHaveBeenCalled();
    });

    test.each(["0", "-1", "abc", "2.5", "Infinity", "1e2"])(
        "logs a clear warning and falls back to default concurrency for invalid override %j",
        (raw) => {
            const warn = vi.fn();
            expect(resolveConcurrency(raw, 10, 4, warn)).toBe(3);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][0]).toContain("MAGE_OBSIDIAN_BUILD_CONCURRENCY");
            expect(warn.mock.calls[0][0]).toContain(raw);
        },
    );

    test("always allows at least one build", () => {
        expect(resolveConcurrency(undefined, 3, 1)).toBe(1);
    });
});
