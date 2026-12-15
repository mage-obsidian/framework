// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DEPENDENCY_CONFIG_FILE_PATH, MAGENTO_ROOT, OUTPUT_THEME_DIR } from "../config/default.ts";
import { withAbsoluteSources } from "./contractPaths.ts";
import { validateContract } from "./contractValidator.ts";

const REGENERATE_HINT =
    "Try running `bin/magento mage-obsidian:frontend:config --generate` to generate the configuration file.";

export type ConfigErrorCode =
    "CONTRACT_READ_ERROR" | "CONTRACT_PARSE_ERROR" | "CONTRACT_INVALID" | "CONTRACT_SOURCE_MISSING";

export class ConfigResolverError extends Error {
    readonly code: ConfigErrorCode;
    readonly details: readonly string[];
    readonly hint: string;

    constructor(
        code: ConfigErrorCode,
        message: string,
        details: readonly string[] = [],
        options?: ErrorOptions,
    ) {
        super(message, options);
        this.name = "ConfigResolverError";
        this.code = code;
        this.details = details;
        this.hint = REGENERATE_HINT;
    }

    format(): string {
        return [this.message, ...this.details, this.hint].join("\n");
    }
}

export interface ModuleDefinition {
    src: string;
    [key: string]: unknown;
}

export interface ThemeDefinition {
    src: string;
    parent?: string | null;
    [key: string]: unknown;
}

export interface FrontendContract {
    schema_version: string;
    mode: string;
    modules: Record<string, ModuleDefinition>;
    themes: Record<string, ThemeDefinition>;
    allModules: string[];
    VUE_COMPONENTS_PATH: string;
    JS_PATH: string;
    FOLDERS_TO_WATCH: string[];
    ALLOWED_EXTENSIONS: string[];
    MODULE_CSS_EXTEND_FILE: string;
    MODULE_CONFIG_FILE: string;
    THEME_CONFIG_FILE: string;
    THEME_CSS_SOURCE_FILE: string;
    THEME_FILES_PATH: string;
    LIB_PATH: string;
    [key: string]: unknown;
}

interface CachedContract {
    mtimeMs: number;
    config: FrontendContract;
    hash: string;
}

let cached: CachedContract | null = null;

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function isFrontendContract(value: unknown): value is FrontendContract {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isExistingDirectory(candidate: unknown): candidate is string {
    if (typeof candidate !== "string" || candidate.trim() === "") {
        return false;
    }
    try {
        return fs.statSync(candidate).isDirectory();
    } catch {
        return false;
    }
}

function assertContractSourcesExist(config: FrontendContract): void {
    const missing: string[] = [];
    for (const [moduleName, definition] of Object.entries(config.modules ?? {})) {
        if (!isExistingDirectory(definition?.src)) {
            missing.push(`  - module "${moduleName}": ${String(definition?.src ?? "(empty)")}`);
        }
    }
    for (const [themeCode, definition] of Object.entries(config.themes ?? {})) {
        if (!isExistingDirectory(definition?.src)) {
            missing.push(`  - theme "${themeCode}": ${String(definition?.src ?? "(empty)")}`);
        }
    }
    if (missing.length > 0) {
        throw new ConfigResolverError(
            "CONTRACT_SOURCE_MISSING",
            `[CONTRACT_SOURCE_MISSING] Missing source path(s) in MageObsidian frontend contract at ${DEPENDENCY_CONFIG_FILE_PATH}:`,
            missing,
        );
    }
}

function loadContractEntry(): CachedContract {
    let stats: fs.Stats;
    try {
        stats = fs.statSync(DEPENDENCY_CONFIG_FILE_PATH);
    } catch (error) {
        throw new ConfigResolverError(
            "CONTRACT_READ_ERROR",
            `Error reading configuration file at ${DEPENDENCY_CONFIG_FILE_PATH}: ${errorMessage(error)}`,
            [],
            { cause: error },
        );
    }

    if (cached && cached.mtimeMs === stats.mtimeMs) {
        return cached;
    }

    let rawConfig: unknown;
    try {
        rawConfig = JSON.parse(fs.readFileSync(DEPENDENCY_CONFIG_FILE_PATH, "utf-8"));
    } catch (error) {
        throw new ConfigResolverError(
            "CONTRACT_PARSE_ERROR",
            `Error reading or parsing configuration file at ${DEPENDENCY_CONFIG_FILE_PATH}: ${errorMessage(error)}`,
            [],
            { cause: error },
        );
    }

    const validation = validateContract(rawConfig);
    if (!validation.ok || !isFrontendContract(rawConfig)) {
        throw new ConfigResolverError(
            "CONTRACT_INVALID",
            `Invalid MageObsidian frontend contract at ${DEPENDENCY_CONFIG_FILE_PATH}:`,
            [
                ...validation.errors.map((message) => `  - ${message}`),
                "If the version differs, the PHP module and JS engine are out of sync — align their versions, then regenerate.",
            ],
        );
    }

    const config = withAbsoluteSources(rawConfig, MAGENTO_ROOT);
    assertContractSourcesExist(config);

    const hash = crypto
        .createHash("sha1")
        .update(
            JSON.stringify({
                modules: config.modules,
                themes: config.themes,
                allModules: config.allModules,
            }),
        )
        .digest("hex");

    cached = { mtimeMs: stats.mtimeMs, config, hash };
    return cached;
}

const getContract = (): FrontendContract => loadContractEntry().config;

export const getMagentoConfig = (): FrontendContract => getContract();
export const getContractHash = (): string => loadContractEntry().hash;
export const getModulesConfigArray = (): [string, ModuleDefinition][] =>
    Object.entries(getContract().modules);
export const getThemesConfigArray = (): [string, ThemeDefinition][] =>
    Object.entries(getContract().themes);
export const getAllMagentoModulesEnabled = (): string[] => getContract().allModules;
export const isDev = (): boolean => getContract().mode !== "production";

export const getOutputDirFromTheme = (themePath: string): string =>
    path.resolve(themePath, OUTPUT_THEME_DIR);

export const getModuleDefinition = (moduleName: string): ModuleDefinition =>
    getContract().modules[moduleName];

export const getThemeDefinition = (themeName: string): ThemeDefinition =>
    getContract().themes[themeName];

export const MODE = process.env.NODE_ENV;

export function resolveLibPath(lib: string): string {
    return path.join(getContract().LIB_PATH, lib);
}

export function resolveNodePath(packageName: string): string {
    try {
        const resolvedPath = import.meta.resolve(packageName);
        return resolvedPath.replace("file://", "");
    } catch (error) {
        console.error(`The package ${packageName} can't be resolved.`);
        throw error;
    }
}

export function resolveLibRealPath(lib: string): string {
    return MODE === "production" ? lib : resolveNodePath(lib);
}

export default {
    ConfigResolverError,
    getMagentoConfig,
    getContractHash,
    getModulesConfigArray,
    getThemesConfigArray,
    getAllMagentoModulesEnabled,
    isDev,
    getOutputDirFromTheme,
    getModuleDefinition,
    getThemeDefinition,
    resolveLibPath,
    resolveNodePath,
    resolveLibRealPath,
};
