// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { mergeConfig } from "./mergeConfig.ts";
import { THEME_MODULE_WEB_PATH } from "../config/default.ts";
import configResolver, { type ThemeDefinition } from "./configResolver.ts";
import { getThemeChain } from "./themeChain.ts";

export interface ThemeConfig {
    includeCssSourceFromParentThemes?: boolean;
    ignoredCssFromModules?: string[] | "all";
    ignoredTailwindConfigFromModules?: string[] | "all";
    scanCmsContent?: boolean;
    exposeNpmPackages?: Array<{ package: string; exposePath: string }>;
    vue?: {
        runtimeOnly?: boolean;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}

interface PlainCacheEntry {
    configPath: string;
    mtimeMs: number;
    config: ThemeConfig;
}

interface ThemeCacheEntry {
    signature: string;
    chain: string[];
    config: ThemeConfig;
}

const themeConfigCache = new Map<string, ThemeCacheEntry>();
const themeConfigPlainCache = new Map<string, PlainCacheEntry>();
let cacheGeneration = 0;

function getThemeConfigPath(themeSrc: string): string {
    return path.join(
        themeSrc,
        THEME_MODULE_WEB_PATH,
        configResolver.getMagentoConfig().THEME_CONFIG_FILE,
    );
}

function statMtime(filePath: string): number | null {
    try {
        return fs.statSync(filePath).mtimeMs;
    } catch {
        return null;
    }
}

function buildCacheSignature(themes: Record<string, ThemeDefinition>, chain: string[]): string {
    const contractHash =
        typeof configResolver.getContractHash === "function"
            ? configResolver.getContractHash()
            : "";
    const parts = [String(cacheGeneration), contractHash];
    for (const name of chain) {
        const def = themes[name];
        const configPath = def?.src ? getThemeConfigPath(def.src) : "";
        const mtime = configPath ? (statMtime(configPath) ?? "missing") : "missing";
        parts.push(`${name}\0${configPath}\0${mtime}`);
    }
    return parts.join("\n");
}

async function loadThemeConfig(
    themeDefinition: ThemeDefinition | undefined,
    themeName: string,
): Promise<ThemeConfig | null> {
    if (!themeDefinition) return null;

    const configPath = getThemeConfigPath(themeDefinition.src);
    const mtimeMs = statMtime(configPath);
    if (mtimeMs === null) {
        themeConfigPlainCache.delete(themeName);
        return {};
    }

    const cached = themeConfigPlainCache.get(themeName);
    if (cached && cached.configPath === configPath && cached.mtimeMs === mtimeMs) {
        return mergeConfig<ThemeConfig>({}, cached.config);
    }

    try {
        const moduleUrl = `${pathToFileURL(path.resolve(configPath)).href}?mtime=${mtimeMs}&v=${cacheGeneration}`;
        const imported = await import(moduleUrl);
        const themeConfig: ThemeConfig = imported.default ?? imported;

        themeConfigPlainCache.set(themeName, { configPath, mtimeMs, config: themeConfig });
        return mergeConfig<ThemeConfig>({}, themeConfig);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Failed to load configuration for theme "${themeName}":`, message);
        return null;
    }
}

export function invalidateTheme(themeName?: string): void {
    cacheGeneration++;
    if (!themeName) {
        themeConfigCache.clear();
        themeConfigPlainCache.clear();
        return;
    }

    const themes = configResolver.getMagentoConfig().themes;
    const chain = themes[themeName] ? getThemeChain(themeName) : [themeName];
    for (const name of chain) {
        themeConfigPlainCache.delete(name);
    }

    for (const [cachedTheme, entry] of themeConfigCache.entries()) {
        if (cachedTheme === themeName || entry.chain.includes(themeName)) {
            themeConfigCache.delete(cachedTheme);
        }
    }
}

export async function getThemeConfig(themeName: string): Promise<ThemeConfig | null> {
    const themes = configResolver.getMagentoConfig().themes;
    const themeDefinition = themes[themeName];
    if (!themeDefinition) {
        themeConfigCache.delete(themeName);
        return null;
    }

    const chain = getThemeChain(themeName);
    const signature = buildCacheSignature(themes, chain);
    const cached = themeConfigCache.get(themeName);
    if (cached && cached.signature === signature) {
        return cached.config;
    }

    let themeConfig = await loadThemeConfig(themeDefinition, themeName);
    if (!themeConfig) return null;

    const includeCssSourceFromParentThemes = themeConfig.includeCssSourceFromParentThemes ?? true;

    for (const name of chain.slice(1)) {
        const ancestorConfig = await loadThemeConfig(themes[name], name);
        themeConfig = mergeConfig<ThemeConfig>(ancestorConfig || {}, themeConfig);
    }

    themeConfig.includeCssSourceFromParentThemes = includeCssSourceFromParentThemes;
    themeConfig.ignoredCssFromModules ??= [];
    themeConfig.exposeNpmPackages ??= [];
    themeConfig.vue ??= {};
    themeConfig.vue.runtimeOnly ??= false;

    themeConfigCache.set(themeName, { signature, chain, config: themeConfig });
    return themeConfig;
}

export default {
    getThemeConfig,
    invalidateTheme,
};
