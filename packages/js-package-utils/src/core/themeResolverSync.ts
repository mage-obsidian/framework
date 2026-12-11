// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import path from "path";
import fs from "fs";
import deepmerge from "deepmerge";
import { THEME_MODULE_WEB_PATH } from "../config/default.ts";
import configResolver, { type ThemeDefinition } from "./configResolver.ts";
import { getThemeChain } from "./themeChain.ts";

export interface ThemeConfig {
    includeCssSourceFromParentThemes?: boolean;
    ignoredCssFromModules?: string[] | "all";
    ignoredTailwindConfigFromModules?: string[] | "all";
    scanCmsContent?: boolean;
    exposeNpmPackages?: string[];
    vue?: {
        runtimeOnly?: boolean;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}

const themeConfigCache = new Map<string, ThemeConfig>();
const themeConfigPlainCache = new Map<string, ThemeConfig>();

function getThemeConfigPath(themeSrc: string): string {
    return path.join(
        themeSrc,
        THEME_MODULE_WEB_PATH,
        configResolver.getMagentoConfig().THEME_CONFIG_FILE,
    );
}

async function loadThemeConfig(
    themeDefinition: ThemeDefinition | undefined,
    themeName: string,
): Promise<ThemeConfig | null> {
    if (!themeDefinition) return null;
    const cachedPlain = themeConfigPlainCache.get(themeName);
    if (cachedPlain) return cachedPlain;

    const configPath = getThemeConfigPath(themeDefinition.src);
    if (!fs.existsSync(configPath)) return {};

    try {
        const imported = await import(pathToFileUrl(configPath));
        const themeConfig: ThemeConfig = imported.default ?? imported;

        themeConfigPlainCache.set(themeName, themeConfig);
        return deepmerge({}, themeConfig);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Failed to load configuration for theme "${themeName}":`, message);
        return null;
    }
}

function pathToFileUrl(filePath: string): string {
    const resolvedPath = path.resolve(filePath);
    const fileUrl = new URL(`file://${resolvedPath}`);
    return fileUrl.href;
}

export async function getThemeConfig(themeName: string): Promise<ThemeConfig | null> {
    const cached = themeConfigCache.get(themeName);
    if (cached) return cached;

    const themes = configResolver.getMagentoConfig().themes;
    const themeDefinition = themes[themeName];
    if (!themeDefinition) return null;

    let themeConfig = await loadThemeConfig(themeDefinition, themeName);
    if (!themeConfig) return null;

    const includeCssSourceFromParentThemes = themeConfig.includeCssSourceFromParentThemes ?? true;

    for (const name of getThemeChain(themeName).slice(1)) {
        const ancestorConfig = await loadThemeConfig(themes[name], name);
        themeConfig = deepmerge(ancestorConfig || {}, themeConfig);
    }

    themeConfig.includeCssSourceFromParentThemes = includeCssSourceFromParentThemes;
    themeConfig.ignoredCssFromModules ??= [];
    themeConfig.exposeNpmPackages ??= [];
    themeConfig.vue ??= {};
    themeConfig.vue.runtimeOnly ??= false;

    themeConfigCache.set(themeName, themeConfig);
    return themeConfig;
}

export default {
    getThemeConfig,
};
