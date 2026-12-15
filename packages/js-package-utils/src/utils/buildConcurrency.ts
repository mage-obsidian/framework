// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
export function resolveConcurrency(
    raw: string | undefined,
    themeCount: number,
    cores: number,
    warn?: (message: string) => void,
): number {
    const trimmed = raw?.trim();
    const hasValue = trimmed !== undefined && trimmed !== "";
    const isPositiveDigits = hasValue && /^\d+$/.test(trimmed);
    const requested = isPositiveDigits ? Number(trimmed) : Number.NaN;
    const valid = isPositiveDigits && Number.isSafeInteger(requested) && requested >= 1;

    if (hasValue && !valid) {
        warn?.(
            `[mage-obsidian] Invalid MAGE_OBSIDIAN_BUILD_CONCURRENCY=${JSON.stringify(raw)} (expected a positive integer >= 1); falling back to default concurrency.`,
        );
    }

    const limit = valid ? requested : cores - 1;

    return Math.max(1, Math.min(themeCount, limit));
}
