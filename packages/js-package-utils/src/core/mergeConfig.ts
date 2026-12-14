// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function cloneValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => cloneValue(item));
    }
    if (isPlainObject(value)) {
        const cloned: Record<string, unknown> = {};
        for (const key of Object.keys(value)) {
            if (UNSAFE_KEYS.has(key)) {
                continue;
            }
            const entry = value[key];
            if (entry !== undefined) {
                cloned[key] = cloneValue(entry);
            }
        }
        return cloned;
    }
    return value;
}

function mergePlainObjects(
    target: Record<string, unknown>,
    source: Record<string, unknown>,
): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const key of Object.keys(target)) {
        if (UNSAFE_KEYS.has(key)) {
            continue;
        }
        const targetVal = target[key];
        if (targetVal !== undefined) {
            result[key] = cloneValue(targetVal);
        }
    }

    for (const key of Object.keys(source)) {
        if (UNSAFE_KEYS.has(key)) {
            continue;
        }
        const sourceVal = source[key];
        if (sourceVal === undefined) {
            continue;
        }
        if (Object.prototype.hasOwnProperty.call(result, key)) {
            result[key] = mergeValues(result[key], sourceVal);
        } else {
            result[key] = cloneValue(sourceVal);
        }
    }

    return result;
}

function mergeValues(targetVal: unknown, sourceVal: unknown): unknown {
    if (sourceVal === undefined) {
        return cloneValue(targetVal);
    }
    if (Array.isArray(targetVal) && Array.isArray(sourceVal)) {
        return [
            ...targetVal.map((item) => cloneValue(item)),
            ...sourceVal.map((item) => cloneValue(item)),
        ];
    }
    if (isPlainObject(targetVal) && isPlainObject(sourceVal)) {
        return mergePlainObjects(targetVal, sourceVal);
    }
    return cloneValue(sourceVal);
}

export function mergeConfig<T1, T2>(target: T1, source: T2): T1 & T2;
export function mergeConfig<T>(target: Partial<T>, source: Partial<T>): T;
export function mergeConfig(target: unknown, source: unknown): unknown {
    return mergeValues(target, source);
}

export default mergeConfig;
