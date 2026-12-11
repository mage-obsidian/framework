// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
/** Themes whose ancestry loops back on itself, as human-readable paths. */
export function findThemeCycles(themes: Record<string, { parent?: string | null }>): string[] {
    const cycles: string[] = [];
    const settled = new Set<string>();

    for (const start of Object.keys(themes)) {
        if (settled.has(start)) continue;

        const path: string[] = [];
        const onPath = new Set<string>();
        let name: string | null | undefined = start;

        while (name && themes[name] && !onPath.has(name) && !settled.has(name)) {
            path.push(name);
            onPath.add(name);
            name = themes[name].parent;
        }

        if (name && onPath.has(name)) {
            cycles.push([...path.slice(path.indexOf(name)), name].join(" -> "));
        }

        for (const visited of path) settled.add(visited);
    }

    return cycles;
}

// Contract versions this build engine understands; ConfigInterface::SCHEMA_VERSION
// on the PHP side must be one of them.
export const SUPPORTED_SCHEMA_VERSIONS = ["1.0.0", "1.1.0", "1.2.0"];
export const EXPECTED_SCHEMA_VERSION = "1.2.0";

// Top-level keys the engine reads off the generated contract. Kept in step with
// the JSON schema in module-modern-frontend/src/etc.
export const REQUIRED_CONTRACT_KEYS = [
    "schema_version",
    "mode",
    "modules",
    "themes",
    "allModules",
    "VUE_COMPONENTS_PATH",
    "JS_PATH",
    "FOLDERS_TO_WATCH",
    "ALLOWED_EXTENSIONS",
    "MODULE_CSS_EXTEND_FILE",
    "MODULE_CONFIG_FILE",
    "THEME_CONFIG_FILE",
    "THEME_CSS_SOURCE_FILE",
    "THEME_FILES_PATH",
    "LIB_PATH",
];

/**
 * Validate the parsed frontend contract.
 *
 * Pure: no IO, no process exit. The caller decides how to react to errors.
 *
 * @param {unknown} config Parsed contract object.
 * @param {string[]} [supported] Schema versions the caller accepts.
 * @returns {{ ok: boolean, errors: string[] }}
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toThemeParentMap(
    themes: Record<string, unknown>,
): Record<string, { parent?: string | null }> {
    const result: Record<string, { parent?: string | null }> = {};
    for (const [name, entry] of Object.entries(themes)) {
        if (isRecord(entry)) {
            result[name] = {
                parent:
                    typeof entry.parent === "string" || entry.parent === null
                        ? entry.parent
                        : undefined,
            };
        }
    }
    return result;
}

export function validateContract(
    config: unknown,
    supported: readonly string[] | string = SUPPORTED_SCHEMA_VERSIONS,
): { ok: boolean; errors: string[] } {
    if (!isRecord(config)) {
        return { ok: false, errors: ["Contract is not a JSON object."] };
    }

    const supportedList = Array.isArray(supported) ? supported : [supported];
    const errors: string[] = [];
    const schemaVersion = typeof config.schema_version === "string" ? config.schema_version : null;

    if (!schemaVersion || !supportedList.includes(schemaVersion)) {
        errors.push(
            `Schema version mismatch: this build engine supports ${supportedList.map((v) => `"${v}"`).join(", ")} ` +
                `but the contract is "${schemaVersion ?? "(missing)"}".`,
        );
    }

    for (const key of REQUIRED_CONTRACT_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(config, key)) {
            errors.push(`Missing required key "${key}".`);
        }
    }

    if (isRecord(config.themes)) {
        for (const cycle of findThemeCycles(toThemeParentMap(config.themes))) {
            errors.push(`Theme inheritance is cyclic: ${cycle}.`);
        }
    }

    return { ok: errors.length === 0, errors };
}
