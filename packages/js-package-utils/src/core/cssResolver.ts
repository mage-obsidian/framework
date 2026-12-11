// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import themeResolver, { type ThemeConfig } from "./themeResolverSync.ts";
import path from "node:path";
import {
    CMS_CONTENT_DIR,
    MODULE_TEMPLATES_PATH,
    MODULE_WEB_PATH,
    THEME_CSS_FOLDER,
    THEME_MODULE_WEB_PATH,
} from "../config/default.ts";
import { resolveFileByTheme, getAllJsVueFilesWithInheritanceCached } from "./moduleResolver.ts";
import configResolver, { type FrontendContract } from "./configResolver.ts";
import { getThemeChain, getThemeChainFromRoot } from "./themeChain.ts";
import fs from "node:fs/promises";

interface CssFileNames {
    moduleCssExtendFile: string;
    themeCssSourceFile: string;
}

let cachedContractRef: FrontendContract | null = null;
let cachedCssFileNames: CssFileNames | null = null;

function getCssFileNames(): CssFileNames {
    const config = configResolver.getMagentoConfig();
    if (cachedContractRef === config && cachedCssFileNames) {
        return cachedCssFileNames;
    }
    cachedContractRef = config;
    cachedCssFileNames = {
        moduleCssExtendFile: config.MODULE_CSS_EXTEND_FILE,
        themeCssSourceFile: config.THEME_CSS_SOURCE_FILE,
    };
    return cachedCssFileNames;
}

const LAYER_ORDER = "@layer theme, base, components, utilities;\n";

async function getThemeImports(
    themeName: string,
    themeConfig?: ThemeConfig | null,
): Promise<string> {
    const resolvedThemeConfig = themeConfig ?? (await themeResolver.getThemeConfig(themeName));
    const { themeCssSourceFile } = getCssFileNames();

    const chain: string[] = [];
    for (const name of getThemeChain(themeName)) {
        chain.unshift(name);
        const config =
            name === themeName ? resolvedThemeConfig : await themeResolver.getThemeConfig(name);
        if (!config?.includeCssSourceFromParentThemes) break;
    }

    let imports = "";
    for (const name of chain) {
        const themePath = configResolver.getThemeDefinition(name).src;
        imports += `@import "${path.join(themePath, THEME_MODULE_WEB_PATH, THEME_CSS_FOLDER, themeCssSourceFile)}";\n`;
    }
    return imports;
}

function resolveModuleCssSourcePath(moduleName: string, themeName: string): string {
    const { moduleCssExtendFile } = getCssFileNames();
    let moduleConfigSourcePath = resolveFileByTheme(
        themeName,
        moduleName,
        path.join("css", moduleCssExtendFile),
    );
    if (!moduleConfigSourcePath) {
        const moduleDefinition = configResolver.getModuleDefinition(moduleName);
        moduleConfigSourcePath = path.join(
            moduleDefinition.src,
            MODULE_WEB_PATH,
            "css",
            moduleCssExtendFile,
        );
    }
    return moduleConfigSourcePath;
}

async function getThemeTemplateSources(themeName: string): Promise<string> {
    let sources = "";
    for (const name of getThemeChainFromRoot(themeName)) {
        sources += `@source "${configResolver.getThemeDefinition(name).src}";\n`;
    }
    return sources;
}

async function getScanExclusions(
    themeName: string,
): Promise<{ ignoreAllModules: boolean; excludedModules: Set<string> }> {
    const themeConfig = await themeResolver.getThemeConfig(themeName);
    const ignored = themeConfig?.ignoredTailwindConfigFromModules;
    return {
        ignoreAllModules: ignored === "all",
        excludedModules: new Set(Array.isArray(ignored) ? ignored : []),
    };
}

async function getTemplateSources(themeName: string): Promise<string> {
    const { ignoreAllModules, excludedModules } = await getScanExclusions(themeName);
    let sources = "";

    if (!ignoreAllModules) {
        for (const [moduleName, moduleConfig] of configResolver.getModulesConfigArray()) {
            if (excludedModules.has(moduleName)) continue;
            const templatesDir = path.join(moduleConfig.src, MODULE_TEMPLATES_PATH);
            try {
                await fs.access(templatesDir);
                sources += `@source "${templatesDir}";\n`;
            } catch {
                // module ships no frontend templates
            }
        }
    }

    sources += await getThemeTemplateSources(themeName);
    sources += await getCmsContentSource(themeName);
    return sources;
}

async function getCmsContentSource(themeName: string): Promise<string> {
    const themeConfig = await themeResolver.getThemeConfig(themeName);
    if (themeConfig?.scanCmsContent === false) return "";

    try {
        await fs.access(CMS_CONTENT_DIR);
    } catch {
        return "";
    }
    return `@source "${CMS_CONTENT_DIR}";\n`;
}

async function getVueComponentsSource(themeName: string): Promise<string> {
    const { ignoreAllModules, excludedModules } = await getScanExclusions(themeName);
    const vueComponents = await getAllJsVueFilesWithInheritanceCached(themeName);
    const vueComponentSources = Object.entries(vueComponents)
        .filter(([key]) => {
            const owner = key.split("/")[0];
            if (owner === "Theme") return true;
            if (ignoreAllModules) return false;
            return !excludedModules.has(owner);
        })
        .map(([, url]) => `@source "${url}";\n`);
    return vueComponentSources.join("");
}

async function getCssImports(themeName: string): Promise<string> {
    const themeConfig = await themeResolver.getThemeConfig(themeName);
    const excludedModules = new Set(
        Array.isArray(themeConfig?.ignoredCssFromModules) ? themeConfig.ignoredCssFromModules : [],
    );
    const modulesConfig = configResolver.getModulesConfigArray();

    const cssSource = await getVueComponentsSource(themeName);
    let cssImports = "";

    if (themeConfig?.ignoredCssFromModules !== "all") {
        for (const [moduleName] of modulesConfig) {
            if (excludedModules.has(moduleName)) continue;

            const filePath = resolveModuleCssSourcePath(moduleName, themeName);
            try {
                await fs.access(filePath);
                cssImports += `@import "${filePath}";\n`;
            } catch {
                // ignore if file doesn't exist
            }
        }
    }

    cssImports += await getThemeImports(themeName, themeConfig);

    const templateSources = await getTemplateSources(themeName);
    return `${LAYER_ORDER}${cssSource}${templateSources}\n${cssImports}`;
}

export default getCssImports;
export { getTemplateSources };
