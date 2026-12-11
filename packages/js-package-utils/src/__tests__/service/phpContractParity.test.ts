// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
    CMS_BASELINE_FILE,
    CMS_CANDIDATES_FILE,
    CMS_CONTENT_DIR,
    DEPENDENCY_CONFIG_FILENAME,
    DEPENDENCY_CONFIG_FILE_PATH,
    MAGENTO_CONFIG_RELATIVE_PATH,
    MAGENTO_ROOT,
    OUTPUT_THEME_DIR,
    THEME_MODULE_WEB_PATH,
} from "../../config/default.ts";
import {
    EXPECTED_SCHEMA_VERSION,
    REQUIRED_CONTRACT_KEYS,
    SUPPORTED_SCHEMA_VERSIONS,
} from "../../core/contractValidator.ts";

const CONFIG_INTERFACE_PATH = fileURLToPath(
    new URL("../../../../module-modern-frontend/src/Api/Data/ConfigInterface.php", import.meta.url),
);
const CONFIG_MANAGER_PATH = fileURLToPath(
    new URL("../../../../module-modern-frontend/src/Service/ConfigManager.php", import.meta.url),
);
const CONTRACT_SCHEMA_PATH = fileURLToPath(
    new URL(
        "../../../../module-modern-frontend/src/etc/mage_obsidian_frontend_contract.schema.json",
        import.meta.url,
    ),
);

const HAS_PHP_PACKAGE =
    existsSync(CONFIG_INTERFACE_PATH) &&
    existsSync(CONFIG_MANAGER_PATH) &&
    existsSync(CONTRACT_SCHEMA_PATH);

const NON_WIRE_PHP_CONSTANTS = new Set([
    "SCHEMA_VERSION",
    "GENERATED_PATH",
    "VITE_GENERATED_PATH",
    "CMS_CONTENT_PATH",
    "CMS_CANDIDATES_FILE",
    "CMS_BASELINE_FILE",
]);

function parsePhpStringConstants(source: string): Record<string, string> {
    const result: Record<string, string> = {};
    const pattern = /public\s+const\s+(?:string\s+)?([A-Z0-9_]+)\s*=\s*(['"])([^'"]*)\2\s*;/g;
    for (const match of source.matchAll(pattern)) {
        result[match[1]] = match[3];
    }
    return result;
}

function parsePhpConstantNames(source: string): string[] {
    const names: string[] = [];
    const pattern = /public\s+const\s+(?:[a-zA-Z_\\|?]+\s+)?([A-Z0-9_]+)\s*=/g;
    for (const match of source.matchAll(pattern)) {
        names.push(match[1]);
    }
    return names;
}

function toPosixRelative(from: string, to: string): string {
    return path.relative(from, to).split(path.sep).join("/");
}

describe.skipIf(!HAS_PHP_PACKAGE)("PHP <-> JS contract parity", () => {
    const configInterfaceSource = HAS_PHP_PACKAGE
        ? readFileSync(CONFIG_INTERFACE_PATH, "utf8")
        : "";
    const configManagerSource = HAS_PHP_PACKAGE ? readFileSync(CONFIG_MANAGER_PATH, "utf8") : "";
    const contractSchema = HAS_PHP_PACKAGE
        ? JSON.parse(readFileSync(CONTRACT_SCHEMA_PATH, "utf8"))
        : null;
    const phpConfig = parsePhpStringConstants(configInterfaceSource);
    const phpManager = parsePhpStringConstants(configManagerSource);
    const phpConstantNames = parsePhpConstantNames(configInterfaceSource);

    it("keeps ConfigInterface::SCHEMA_VERSION aligned with contractValidator and JSON schema", () => {
        expect(phpConfig.SCHEMA_VERSION).toBe(EXPECTED_SCHEMA_VERSION);
        expect(SUPPORTED_SCHEMA_VERSIONS).toContain(phpConfig.SCHEMA_VERSION);
        expect(contractSchema.properties.schema_version.enum).toContain(phpConfig.SCHEMA_VERSION);
    });

    it("keeps shared output and CMS paths aligned between ConfigInterface and config/default.ts", () => {
        expect(OUTPUT_THEME_DIR).toBe(`${THEME_MODULE_WEB_PATH}${phpConfig.GENERATED_PATH}`);
        expect(toPosixRelative(MAGENTO_ROOT, CMS_CONTENT_DIR)).toBe(
            `var/${phpConfig.CMS_CONTENT_PATH}`,
        );
        expect(CMS_CANDIDATES_FILE).toBe(phpConfig.CMS_CANDIDATES_FILE);
        expect(CMS_BASELINE_FILE).toBe(phpConfig.CMS_BASELINE_FILE);
    });

    it("keeps the contract JSON file path aligned between ConfigManager and config/default.ts", () => {
        const expectedRelativePath = `${phpManager.CONFIG_FILE}${phpManager.JSON_EXTENSION}`;

        expect(`${MAGENTO_CONFIG_RELATIVE_PATH}${DEPENDENCY_CONFIG_FILENAME}`).toBe(
            expectedRelativePath,
        );
        expect(toPosixRelative(MAGENTO_ROOT, DEPENDENCY_CONFIG_FILE_PATH)).toBe(
            expectedRelativePath,
        );
    });

    it("keeps REQUIRED_CONTRACT_KEYS aligned with the PHP JSON schema and ConfigInterface", () => {
        expect([...REQUIRED_CONTRACT_KEYS].sort()).toEqual([...contractSchema.required].sort());

        const uppercaseRequiredKeys = REQUIRED_CONTRACT_KEYS.filter((key) =>
            /^[A-Z0-9_]+$/.test(key),
        );
        const wirePhpConstants = phpConstantNames.filter(
            (name) => !NON_WIRE_PHP_CONSTANTS.has(name),
        );

        expect([...uppercaseRequiredKeys].sort()).toEqual([...wirePhpConstants].sort());
    });
});
