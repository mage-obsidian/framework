// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import fs from "fs";
import path from "path";
import { init, parse } from "es-module-lexer";
import themeResolver from "./themeResolverSync.ts";
import moduleResolver from "./moduleResolver.ts";
import configResolver from "./configResolver.ts";
import type { InterceptorType } from "../runtime/interceptorManager.ts";

const interceptorsRegisteredByTheme = new Map();
const generatedInterceptorsCache = new Map();
export const KEY_INTERCEPTED = "originalIntercepted";

/**
 * Resolves the absolute path of a file using the cached file map
 * @param {string} identifier
 * @param {Object} fileMap
 * @returns {string|null}
 */
function resolvePathFromMap(identifier, fileMap) {
    const [moduleName, relativePath] = identifier.split("::");
    if (!moduleName || !relativePath) return null;

    const parsed = path.parse(relativePath);
    const keyPath = path.join(parsed.dir, parsed.name);
    const key = `${moduleName}/${keyPath}`;

    return fileMap[key] || null;
}

async function registerInterceptors(themeName): Promise<Record<string, any[]>> {
    if (interceptorsRegisteredByTheme.has(themeName)) {
        return interceptorsRegisteredByTheme.get(themeName);
    }

    const themeConfig = await themeResolver.getThemeConfig(themeName);
    const modulesConfig = await moduleResolver.getModuleConfigByThemeConfig(themeName, themeConfig);
    if (!modulesConfig || modulesConfig.interceptors === undefined) {
        interceptorsRegisteredByTheme.set(themeName, {});
        return {};
    }
    // Map<Target, Map<PluginName, PluginConfig>>
    const interceptorsMap = new Map<string, Map<string, any>>();
    for (const [interceptorName, interceptorDefinition] of Object.entries(
        modulesConfig.interceptors,
    ) as [string, any][]) {
        const { target } = interceptorDefinition;
        if (!interceptorName || !target) continue;

        if (!interceptorsMap.has(target)) {
            interceptorsMap.set(target, new Map());
        }

        const targetPlugins = interceptorsMap.get(target);

        if (targetPlugins.has(interceptorName)) {
            // Merge existing plugin config with new config (allows overriding sortOrder, active, etc.)
            const existing = targetPlugins.get(interceptorName);
            targetPlugins.set(interceptorName, { ...existing, ...interceptorDefinition });
        } else {
            targetPlugins.set(interceptorName, { name: interceptorName, ...interceptorDefinition });
        }
    }

    // Convert Map to structured object and sort plugins
    const result: Record<string, any[]> = {};
    for (const [target, pluginsMap] of interceptorsMap) {
        const plugins = Array.from(pluginsMap.values())
            .filter((p) => p.active !== false) // Filter out inactive plugins
            .sort((a, b) => (a.sortOrder ?? 10) - (b.sortOrder ?? 10));

        if (plugins.length > 0) {
            result[target] = plugins;
        }
    }

    interceptorsRegisteredByTheme.set(themeName, result);
    return result;
}

const INTERCEPTOR_TYPES: readonly InterceptorType[] = ["before", "around", "after"];
const STAR_REEXPORT = /^export\s*\*\s*from/;

interface ModuleExports {
    names: Set<string>;
    reexportsAll: boolean;
}

function fail(message: string): never {
    throw new Error(`[mage-obsidian:interceptors] ${message}`);
}

async function readExports(filePath: string): Promise<ModuleExports> {
    await init;
    const source = fs.readFileSync(filePath, "utf-8");
    let lexed: ReturnType<typeof parse>;
    try {
        lexed = parse(source, filePath);
    } catch (error) {
        fail(`cannot read the exports of ${filePath}: ${error.message}`);
    }
    const [imports, exports] = lexed;
    return {
        names: new Set(exports.map((entry) => entry.n)),
        reexportsAll: imports.some((entry) => STAR_REEXPORT.test(source.slice(entry.ss, entry.s))),
    };
}

function isVueComponent(filePath: string): boolean {
    return path.extname(filePath) === ".vue";
}

function parseInterceptorExport(exportName: string) {
    const type = INTERCEPTOR_TYPES.find(
        (candidate) => exportName.startsWith(candidate) && exportName.length > candidate.length,
    );
    return type ? { type, method: exportName.slice(type.length) } : null;
}

function lowerFirst(name: string): string {
    return name.charAt(0).toLowerCase() + name.slice(1);
}

function matchTargetExport(method: string, targetExports: Set<string>): string | null {
    if (targetExports.has(method)) return method;
    const candidate = lowerFirst(method);
    return targetExports.has(candidate) ? candidate : null;
}

function missingExportMessage(interceptorConfig, exportName, method, target, targetExports) {
    const starHint = targetExports.reexportsAll
        ? ` Its "export * from" re-exports cannot be checked statically: export "${lowerFirst(method)}" from the target itself.`
        : "";
    return (
        `Interceptor "${interceptorConfig.name}" (${interceptorConfig.interceptor}) exports "${exportName}", ` +
        `but ${target} does not export "${lowerFirst(method)}".${starHint}`
    );
}

async function generateInterceptors(themeName) {
    if (generatedInterceptorsCache.has(themeName)) {
        return generatedInterceptorsCache.get(themeName);
    }

    const interceptorsConfig = await registerInterceptors(themeName);

    let allFilesMap;
    try {
        allFilesMap = moduleResolver.getAllJsVueFilesWithInheritanceCached(themeName);
    } catch (e) {
        console.warn(
            `Cache not found for theme ${themeName} (${e.message}), falling back to async generation.`,
        );
        allFilesMap = await moduleResolver.getAllJsVueFilesWithInheritance(themeName);
    }

    const interceptors = {};

    for (const [target, plugins] of Object.entries(interceptorsConfig)) {
        const targetPath = resolvePathFromMap(target, allFilesMap);
        if (!targetPath) {
            console.warn(`Target module not found for identifier: ${target}`);
            continue;
        }
        if (isVueComponent(targetPath)) {
            const names = plugins.map((plugin) => `"${plugin.name}"`).join(", ");
            fail(
                `Interceptor ${names} targets ${target}, a Vue single-file component (${targetPath}). ` +
                    `Only .js and .ts modules can be intercepted.`,
            );
        }

        const targetExports = await readExports(targetPath);
        const interceptedMethods = new Set<string>();
        const validInterceptors = [];

        for (const interceptorConfig of plugins) {
            const interceptorPath = resolvePathFromMap(interceptorConfig.interceptor, allFilesMap);
            if (!interceptorPath) {
                console.warn(`Interceptor module not found: ${interceptorConfig.interceptor}`);
                continue;
            }
            if (isVueComponent(interceptorPath)) {
                fail(
                    `Interceptor "${interceptorConfig.name}" points to ${interceptorConfig.interceptor}, ` +
                        `a Vue single-file component (${interceptorPath}). Interceptors must be .js or .ts modules.`,
                );
            }

            const methods = [];
            for (const exportName of (await readExports(interceptorPath)).names) {
                const parsed = parseInterceptorExport(exportName);
                if (!parsed) continue;

                const targetMethod =
                    matchTargetExport(parsed.method, targetExports.names) ??
                    fail(
                        missingExportMessage(
                            interceptorConfig,
                            exportName,
                            parsed.method,
                            target,
                            targetExports,
                        ),
                    );

                interceptedMethods.add(targetMethod);
                methods.push({
                    exportName,
                    type: parsed.type,
                    targetMethod,
                    sortOrder: interceptorConfig.sortOrder,
                });
            }

            if (methods.length > 0) {
                validInterceptors.push({ ...interceptorConfig, path: interceptorPath, methods });
            }
        }

        if (interceptedMethods.size > 0) {
            interceptors[target] = {
                targetPath,
                interceptors: validInterceptors,
                source: generateInterceptorCode(
                    target,
                    targetPath,
                    validInterceptors,
                    interceptedMethods,
                    targetExports.names.has("default"),
                ),
            };
        }
    }

    generatedInterceptorsCache.set(themeName, interceptors);
    return interceptors;
}

function generateInterceptorCode(
    target: string,
    targetPath: string,
    interceptors,
    interceptedMethods: Set<string>,
    targetHasDefault: boolean,
) {
    const managerPath = configResolver.resolveLibRealPath(
        "mage-obsidian/runtime/interceptorManager",
    );
    const originalId = JSON.stringify(`${targetPath}?${KEY_INTERCEPTED}`);

    const lines = [
        `import interceptorManager from ${JSON.stringify(managerPath)};`,
        `import * as originalModule from ${originalId};`,
        ...interceptors.map(
            (interceptor, index) =>
                `import * as interceptor_${index} from ${JSON.stringify(interceptor.path)};`,
        ),
        `export * from ${originalId};`,
    ];
    if (targetHasDefault && !interceptedMethods.has("default")) {
        lines.push(`export { default } from ${originalId};`);
    }

    interceptors.forEach((interceptor, index) => {
        for (const method of interceptor.methods) {
            const methodKey = `${target}::${method.targetMethod}`;
            const sortOrder = Number.isFinite(method.sortOrder) ? method.sortOrder : 10;
            lines.push(
                `interceptorManager.addInterceptor(${JSON.stringify(methodKey)}, ${JSON.stringify(interceptor.name)}, ${JSON.stringify(method.type)}, interceptor_${index}.${method.exportName}, ${sortOrder});`,
            );
        }
    });

    lines.push(
        `const proxy = interceptorManager.intercept({ ...originalModule }, ${JSON.stringify(target)}, true);`,
    );
    for (const method of interceptedMethods) {
        lines.push(
            method === "default"
                ? "export default proxy.default;"
                : `export const ${method} = proxy.${method};`,
        );
    }

    return `${lines.join("\n")}\n`;
}

function invalidateTheme(themeName?) {
    themeName = themeName ?? process.env.CURRENT_THEME;
    interceptorsRegisteredByTheme.delete(themeName);
    generatedInterceptorsCache.delete(themeName);
}

export default {
    registerInterceptors,
    generateInterceptors,
    invalidateTheme,
    KEY_INTERCEPTED,
};
