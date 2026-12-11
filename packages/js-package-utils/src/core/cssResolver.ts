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

function getThemeTemplateSourcePaths(themeName: string): string[] {
    return getThemeChainFromRoot(themeName).map(
        (name) => configResolver.getThemeDefinition(name).src,
    );
}

function getScanExclusionsFromConfig(themeConfig: ThemeConfig | null): {
    ignoreAllModules: boolean;
    excludedModules: Set<string>;
} {
    const ignored = themeConfig?.ignoredTailwindConfigFromModules;
    return {
        ignoreAllModules: ignored === "all",
        excludedModules: new Set(Array.isArray(ignored) ? ignored : []),
    };
}

async function pathExists(targetPath: string): Promise<boolean> {
    try {
        await fs.access(targetPath);
        return true;
    } catch {
        return false;
    }
}

function toDirectoryPrefixes(directoryPaths: readonly string[]): {
    exact: Set<string>;
    prefixes: string[];
} {
    const exact = new Set<string>();
    const prefixes: string[] = [];
    for (const dir of directoryPaths) {
        const normalized = path.resolve(dir);
        if (exact.has(normalized)) continue;
        exact.add(normalized);
        prefixes.push(normalized.endsWith(path.sep) ? normalized : `${normalized}${path.sep}`);
    }
    return { exact, prefixes };
}

function isCoveredByDirectories(
    filePath: string,
    dirs: { exact: ReadonlySet<string>; prefixes: readonly string[] },
): boolean {
    const normalizedFile = path.resolve(filePath);
    if (dirs.exact.has(normalizedFile)) return true;
    for (const prefix of dirs.prefixes) {
        if (normalizedFile.startsWith(prefix)) {
            return true;
        }
    }
    return false;
}

function deduplicatePaths(paths: readonly string[]): string[] {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const entry of paths) {
        const normalized = path.resolve(entry);
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        unique.push(entry);
    }
    return unique;
}

function formatSources(paths: readonly string[]): string {
    return paths.map((entry) => `@source "${entry}";\n`).join("");
}

async function getCmsContentSourcePath(themeConfig: ThemeConfig | null): Promise<string | null> {
    if (themeConfig?.scanCmsContent === false) return null;
    return (await pathExists(CMS_CONTENT_DIR)) ? CMS_CONTENT_DIR : null;
}

async function getTemplateSourcePaths(
    themeName: string,
    themeConfig: ThemeConfig | null,
): Promise<string[]> {
    const { ignoreAllModules, excludedModules } = getScanExclusionsFromConfig(themeConfig);

    const moduleTemplateDirsPromise = ignoreAllModules
        ? Promise.resolve<string[]>([])
        : Promise.all(
              configResolver
                  .getModulesConfigArray()
                  .filter(([moduleName]) => !excludedModules.has(moduleName))
                  .map(async ([, moduleConfig]): Promise<string | null> => {
                      const templatesDir = path.join(moduleConfig.src, MODULE_TEMPLATES_PATH);
                      return (await pathExists(templatesDir)) ? templatesDir : null;
                  }),
          ).then((dirs) => dirs.filter((dir): dir is string => dir !== null));

    const [moduleTemplateDirs, cmsPath] = await Promise.all([
        moduleTemplateDirsPromise,
        getCmsContentSourcePath(themeConfig),
    ]);

    const themePaths = getThemeTemplateSourcePaths(themeName);
    const allPaths = [...moduleTemplateDirs, ...themePaths];
    if (cmsPath) {
        allPaths.push(cmsPath);
    }
    return deduplicatePaths(allPaths);
}

async function getTemplateSources(themeName: string): Promise<string> {
    const themeConfig = await themeResolver.getThemeConfig(themeName);
    const paths = await getTemplateSourcePaths(themeName, themeConfig);
    return formatSources(paths);
}

async function getVueComponentSourcePaths(
    themeName: string,
    themeConfig: ThemeConfig | null,
    directorySources: readonly string[],
): Promise<string[]> {
    const { ignoreAllModules, excludedModules } = getScanExclusionsFromConfig(themeConfig);
    const vueComponents = await getAllJsVueFilesWithInheritanceCached(themeName);
    const dirIndex = toDirectoryPrefixes(directorySources);
    const filteredPaths = Object.entries(vueComponents)
        .filter(([key]) => {
            const owner = key.split("/")[0];
            if (owner === "Theme") return true;
            if (ignoreAllModules) return false;
            return !excludedModules.has(owner);
        })
        .map(([, url]) => url)
        .filter((url) => !isCoveredByDirectories(url, dirIndex));

    return deduplicatePaths(filteredPaths);
}

async function getCssImports(themeName: string): Promise<string> {
    const themeConfig = await themeResolver.getThemeConfig(themeName);
    const excludedModules = new Set(
        Array.isArray(themeConfig?.ignoredCssFromModules) ? themeConfig.ignoredCssFromModules : [],
    );
    const modulesConfig = configResolver.getModulesConfigArray();

    const templateSourcePaths = await getTemplateSourcePaths(themeName, themeConfig);

    const moduleImportsPromise =
        themeConfig?.ignoredCssFromModules === "all"
            ? Promise.resolve<string[]>([])
            : Promise.all(
                  modulesConfig
                      .filter(([moduleName]) => !excludedModules.has(moduleName))
                      .map(async ([moduleName]): Promise<string | null> => {
                          const filePath = resolveModuleCssSourcePath(moduleName, themeName);
                          return (await pathExists(filePath)) ? `@import "${filePath}";\n` : null;
                      }),
              ).then((entries) => entries.filter((entry): entry is string => entry !== null));

    const [vueComponentPaths, moduleImports, themeImports] = await Promise.all([
        getVueComponentSourcePaths(themeName, themeConfig, templateSourcePaths),
        moduleImportsPromise,
        getThemeImports(themeName, themeConfig),
    ]);

    const allSources = formatSources(
        deduplicatePaths([...vueComponentPaths, ...templateSourcePaths]),
    );
    const cssImports = `${moduleImports.join("")}${themeImports}`;
    return `${LAYER_ORDER}${allSources}\n${cssImports}`;
}

export default getCssImports;
export { getTemplateSources };
