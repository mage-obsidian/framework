// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import path from "path";
import configResolver, { type FrontendContract } from "./configResolver.ts";
import {
    ALL_JS_VUE_FILES_WITH_INHERITANCE_FILE_NAME,
    MODULE_WEB_PATH,
    PRECOMPILED_FOLDER,
    THEME_MODULE_WEB_PATH,
} from "../config/default.ts";
import getFilesFromFolders, { type FolderSearchConfig } from "../utils/findComponents.ts";
import { getThemeChain, getThemeChainFromRoot } from "./themeChain.ts";
import fs from "fs";
import deepmerge from "deepmerge";

export type FileMap = Record<string, string>;
export type ModuleConfig = Record<string, unknown>;

interface ContractSettings {
    defaultFoldersToMap: readonly FolderSearchConfig[];
    moduleConfigFile: string;
}

let cachedContractRef: FrontendContract | null = null;
let cachedContractSettings: ContractSettings | null = null;

function getContractSettings(): ContractSettings {
    const config = configResolver.getMagentoConfig();
    if (cachedContractRef === config && cachedContractSettings) {
        return cachedContractSettings;
    }
    cachedContractRef = config;
    cachedContractSettings = {
        defaultFoldersToMap: [
            {
                src: config.VUE_COMPONENTS_PATH,
                ext: ["vue", "ts", "js"],
            },
            {
                src: config.JS_PATH,
                ext: ["ts", "js"],
            },
        ],
        moduleConfigFile: config.MODULE_CONFIG_FILE,
    };
    return cachedContractSettings;
}

const cachedModulesByTheme = new Map<string, FileMap>();

const CACHE_KEY_SEP = "\0";
const cacheKey = (themeName: string): string =>
    `${themeName}${CACHE_KEY_SEP}${configResolver.getContractHash()}`;

const precompiledFileCache = new Map<string, { mtimeMs: number; data: FileMap }>();

async function getAllJsVueFilesFromActiveModules(): Promise<FileMap> {
    const { defaultFoldersToMap } = getContractSettings();
    const result: FileMap = {};
    for (const entry of configResolver.getModulesConfigArray()) {
        const [moduleName, moduleConfig] = entry;
        const moduleResult = await getFilesFromFolders(
            moduleName,
            path.resolve(moduleConfig.src, MODULE_WEB_PATH),
            defaultFoldersToMap,
        );
        Object.assign(result, moduleResult);
    }
    return result;
}

async function getAllJsVueFilesFromTheme(themeName: string): Promise<FileMap> {
    const { defaultFoldersToMap } = getContractSettings();
    let result: FileMap = {};

    for (const name of getThemeChainFromRoot(themeName)) {
        const theme = configResolver.getMagentoConfig().themes[name];

        for (const moduleName of configResolver.getAllMagentoModulesEnabled()) {
            const modulePath = path.resolve(theme.src, moduleName, THEME_MODULE_WEB_PATH);
            const moduleResult = await getFilesFromFolders(
                moduleName,
                modulePath,
                defaultFoldersToMap,
            );
            if (moduleResult) {
                result = deepmerge(result, moduleResult);
            }
        }

        const moduleResult = await getFilesFromFolders(
            configResolver.getMagentoConfig().THEME_FILES_PATH,
            path.resolve(theme.src, THEME_MODULE_WEB_PATH),
            defaultFoldersToMap,
        );
        result = deepmerge(result, moduleResult);
    }

    return result;
}

function getAllJsVueFilesWithInheritanceCached(themeName?: string): FileMap {
    const resolvedTheme = themeName ?? process.env.CURRENT_THEME ?? "";
    const filePath = path.join(
        PRECOMPILED_FOLDER,
        resolvedTheme,
        ALL_JS_VUE_FILES_WITH_INHERITANCE_FILE_NAME,
    );
    const { mtimeMs } = fs.statSync(filePath);
    const cached = precompiledFileCache.get(resolvedTheme);
    if (cached && cached.mtimeMs === mtimeMs) {
        return cached.data;
    }
    const data: FileMap = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    precompiledFileCache.set(resolvedTheme, { mtimeMs, data });
    return data;
}

async function getAllJsVueFilesWithInheritance(themeName?: string): Promise<FileMap> {
    const resolvedTheme = themeName ?? process.env.CURRENT_THEME ?? "";
    const key = cacheKey(resolvedTheme);
    const cached = cachedModulesByTheme.get(key);
    if (cached) {
        return cached;
    }
    const allJsVueFilesFromModules = await getAllJsVueFilesFromActiveModules();
    const allJsVueFilesFromThemes = await getAllJsVueFilesFromTheme(resolvedTheme);
    const merged = deepmerge(allJsVueFilesFromModules, allJsVueFilesFromThemes);
    cachedModulesByTheme.set(key, merged);
    return merged;
}

const moduleConfigByThemeCache = new Map<string, ModuleConfig>();

function invalidateTheme(themeName?: string): void {
    const resolvedTheme = themeName ?? process.env.CURRENT_THEME;
    if (!resolvedTheme) return;
    const prefix = `${resolvedTheme}${CACHE_KEY_SEP}`;
    for (const key of cachedModulesByTheme.keys()) {
        if (key.startsWith(prefix)) cachedModulesByTheme.delete(key);
    }
    for (const key of moduleConfigByThemeCache.keys()) {
        if (key.startsWith(prefix)) moduleConfigByThemeCache.delete(key);
    }
    precompiledFileCache.delete(resolvedTheme);
}

function getModuleConfigPath(moduleSrc: string): string {
    return path.join(moduleSrc, "view/frontend/web/", getContractSettings().moduleConfigFile);
}

function resolveFileByTheme(
    themeName: string,
    moduleName: string,
    filePath: string,
): string | null {
    for (const name of getThemeChain(themeName)) {
        const theme = configResolver.getMagentoConfig().themes[name];
        const fullFilePath = path.join(theme.src, moduleName, "web", filePath);
        if (fs.existsSync(fullFilePath)) {
            return fullFilePath;
        }
    }
    return null;
}

async function resolveModuleConfig(
    moduleName: string,
    themeName: string,
): Promise<ModuleConfig | null> {
    const { moduleConfigFile } = getContractSettings();
    const module = configResolver.getMagentoConfig().modules[moduleName];
    let moduleConfigSourcePath = resolveFileByTheme(themeName, moduleName, moduleConfigFile);

    if (!moduleConfigSourcePath && !module) {
        return null;
    }
    if (!moduleConfigSourcePath) {
        moduleConfigSourcePath = getModuleConfigPath(module.src);
    }
    if (!fs.existsSync(moduleConfigSourcePath)) {
        return null;
    }

    const moduleConfig = await import(moduleConfigSourcePath);
    return moduleConfig.default ?? moduleConfig;
}

async function getModuleConfigByThemeConfig(
    themeName: string,
    themeConfig: unknown,
): Promise<ModuleConfig | null> {
    const key = cacheKey(themeName);
    const cached = moduleConfigByThemeCache.get(key);
    if (cached) {
        return cached;
    }
    if (!themeConfig) return null;
    const modules = configResolver.getAllMagentoModulesEnabled();
    let modulesConfig: ModuleConfig = {};

    for (const moduleName of modules) {
        const moduleConfig = await resolveModuleConfig(moduleName, themeName);
        if (!moduleConfig) continue;
        modulesConfig = deepmerge(modulesConfig, moduleConfig);
    }

    moduleConfigByThemeCache.set(key, modulesConfig);
    return modulesConfig;
}

export default {
    getAllJsVueFilesWithInheritance,
    getAllJsVueFilesWithInheritanceCached,
    getModuleConfigByThemeConfig,
    resolveFileByTheme,
    invalidateTheme,
};

export {
    getModuleConfigByThemeConfig,
    resolveFileByTheme,
    getAllJsVueFilesWithInheritance,
    getAllJsVueFilesWithInheritanceCached,
    invalidateTheme,
};
