// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import path from "path";
import { pathToFileURL } from "url";
import themeResolver from "./themeResolverSync.ts";
import moduleResolver from "./moduleResolver.ts";
import interceptorManager, {
    type InterceptorHandler,
    type InterceptorType,
} from "../runtime/interceptorManager.ts";
import configResolver from "./configResolver.ts";

export interface InterceptorConfig {
    name: string;
    target: string;
    interceptor: string;
    sortOrder?: number;
    active?: boolean;
}

export interface InterceptorMethodRecord {
    exportName: string;
    type: InterceptorType;
    targetMethod: string;
    sortOrder?: number;
}

export interface ResolvedInterceptor extends InterceptorConfig {
    path: string;
    methods: InterceptorMethodRecord[];
}

export interface GeneratedInterceptorEntry {
    proxy: Record<string, unknown>;
    targetPath: string;
    targetModule: Record<string, unknown>;
    interceptors: ResolvedInterceptor[];
    source: string;
}

const interceptorsRegisteredByTheme = new Map<string, Record<string, InterceptorConfig[]>>();
const generatedInterceptorsCache = new Map<string, Record<string, GeneratedInterceptorEntry>>();
export const KEY_INTERCEPTED = "originalIntercepted";

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseInterceptorConfig(value: unknown): InterceptorConfig | null {
    if (!isRecord(value)) return null;
    if (typeof value.target !== "string" || typeof value.interceptor !== "string") return null;
    return {
        name: typeof value.name === "string" ? value.name : "",
        target: value.target,
        interceptor: value.interceptor,
        sortOrder: typeof value.sortOrder === "number" ? value.sortOrder : undefined,
        active: typeof value.active === "boolean" ? value.active : undefined,
    };
}

function resolvePathFromMap(identifier: string, fileMap: Record<string, string>): string | null {
    const [moduleName, relativePath] = identifier.split("::");
    if (!moduleName || !relativePath) return null;

    const parsed = path.parse(relativePath);
    const keyPath = path.join(parsed.dir, parsed.name);
    const key = `${moduleName}/${keyPath}`;

    return fileMap[key] || null;
}

async function registerInterceptors(
    themeName: string,
): Promise<Record<string, InterceptorConfig[]>> {
    const cached = interceptorsRegisteredByTheme.get(themeName);
    if (cached) {
        return cached;
    }

    const themeConfig = await themeResolver.getThemeConfig(themeName);
    const modulesConfig = await moduleResolver.getModuleConfigByThemeConfig(themeName, themeConfig);
    if (!modulesConfig || !isRecord(modulesConfig.interceptors)) {
        interceptorsRegisteredByTheme.set(themeName, {});
        return {};
    }

    const interceptorsMap = new Map<string, Map<string, InterceptorConfig>>();
    for (const [interceptorName, rawDefinition] of Object.entries(modulesConfig.interceptors)) {
        const interceptorDefinition = parseInterceptorConfig(rawDefinition);
        if (!interceptorName || !interceptorDefinition) continue;
        const { target } = interceptorDefinition;
        if (!target) continue;

        let targetPlugins = interceptorsMap.get(target);
        if (!targetPlugins) {
            targetPlugins = new Map();
            interceptorsMap.set(target, targetPlugins);
        }

        const existing = targetPlugins.get(interceptorName);
        if (existing) {
            targetPlugins.set(interceptorName, { ...existing, ...interceptorDefinition });
        } else {
            targetPlugins.set(interceptorName, { ...interceptorDefinition });
        }
    }

    const result: Record<string, InterceptorConfig[]> = {};
    for (const [target, pluginsMap] of interceptorsMap) {
        const plugins = Array.from(pluginsMap.values())
            .filter((p) => p.active !== false)
            .sort((a, b) => (a.sortOrder || 10) - (b.sortOrder || 10));

        if (plugins.length > 0) {
            result[target] = plugins;
        }
    }

    interceptorsRegisteredByTheme.set(themeName, result);
    return result;
}

async function generateInterceptors(
    themeName: string,
): Promise<Record<string, GeneratedInterceptorEntry>> {
    const cached = generatedInterceptorsCache.get(themeName);
    if (cached) {
        return cached;
    }

    const interceptorsConfig = await registerInterceptors(themeName);

    let allFilesMap: Record<string, string>;
    try {
        allFilesMap = moduleResolver.getAllJsVueFilesWithInheritanceCached(themeName);
    } catch (e) {
        console.warn(
            `Cache not found for theme ${themeName} (${errorMessage(e)}), falling back to async generation.`,
        );
        allFilesMap = await moduleResolver.getAllJsVueFilesWithInheritance(themeName);
    }

    const interceptors: Record<string, GeneratedInterceptorEntry> = {};

    for (const [target, plugins] of Object.entries(interceptorsConfig)) {
        const targetPath = resolvePathFromMap(target, allFilesMap);
        if (!targetPath) {
            console.warn(`Target module not found for identifier: ${target}`);
            continue;
        }

        let targetModule: Record<string, unknown>;
        try {
            targetModule = await import(pathToFileURL(targetPath).href);
        } catch (e) {
            console.error(`Failed to import target module ${target}:`, errorMessage(e));
            continue;
        }

        const targetExports = Object.keys(targetModule);
        const methodsToIntercept = new Set<string>();

        const validInterceptors: ResolvedInterceptor[] = [];
        for (const interceptorConfig of plugins) {
            const interceptorPath = resolvePathFromMap(interceptorConfig.interceptor, allFilesMap);
            if (!interceptorPath) {
                console.warn(`Interceptor module not found: ${interceptorConfig.interceptor}`);
                continue;
            }

            let interceptorModule: Record<string, unknown>;
            try {
                interceptorModule = await import(pathToFileURL(interceptorPath).href);
            } catch (e) {
                console.error(
                    `Failed to import interceptor module ${interceptorConfig.interceptor}:`,
                    errorMessage(e),
                );
                continue;
            }

            const interceptorMethods: InterceptorMethodRecord[] = [];
            for (const interceptorExport of Object.keys(interceptorModule)) {
                let type: InterceptorType;
                let targetMethod: string;

                if (interceptorExport.startsWith("before")) {
                    type = "before";
                    targetMethod = interceptorExport.substring(6);
                } else if (interceptorExport.startsWith("around")) {
                    type = "around";
                    targetMethod = interceptorExport.substring(6);
                } else if (interceptorExport.startsWith("after")) {
                    type = "after";
                    targetMethod = interceptorExport.substring(5);
                } else {
                    continue;
                }

                if (!targetExports.includes(targetMethod) && targetMethod !== "default") {
                    const lowerFirst = targetMethod.charAt(0).toLowerCase() + targetMethod.slice(1);
                    if (targetExports.includes(lowerFirst)) {
                        targetMethod = lowerFirst;
                    } else {
                        throw new Error(
                            `Interceptor ${interceptorConfig.name} (${interceptorConfig.interceptor}) exports '${interceptorExport}' but target ${target} does not export '${targetMethod}'`,
                        );
                    }
                }

                if (typeof targetModule[targetMethod] !== "function") {
                    console.warn(
                        `Interceptor ${interceptorConfig.name} (${interceptorConfig.interceptor}) exports '${interceptorExport}' but target ${target} export '${targetMethod}' is not a function.`,
                    );
                    continue;
                }

                const exportedHandler = interceptorModule[interceptorExport];
                if (typeof exportedHandler !== "function") {
                    continue;
                }

                const handler: InterceptorHandler = function (this: unknown, ...args: unknown[]) {
                    return Reflect.apply(exportedHandler, this, args);
                };

                const methodKey = `${target}::${targetMethod}`;
                interceptorManager.addInterceptor(
                    methodKey,
                    interceptorConfig.name,
                    type,
                    handler,
                    interceptorConfig.sortOrder,
                );

                methodsToIntercept.add(targetMethod);
                interceptorMethods.push({
                    exportName: interceptorExport,
                    type,
                    targetMethod,
                    sortOrder: interceptorConfig.sortOrder,
                });
            }

            if (interceptorMethods.length > 0) {
                validInterceptors.push({
                    ...interceptorConfig,
                    path: interceptorPath,
                    methods: interceptorMethods,
                });
            }
        }

        if (methodsToIntercept.size > 0) {
            const wrapper: Record<string, unknown> = { ...targetModule };
            const proxy = interceptorManager.intercept(wrapper, target, true);

            const source = generateInterceptorCode(
                target,
                targetPath,
                validInterceptors,
                targetExports,
            );

            interceptors[target] = {
                proxy,
                targetPath,
                targetModule,
                interceptors: validInterceptors,
                source,
            };
        }
    }

    generatedInterceptorsCache.set(themeName, interceptors);
    return interceptors;
}

function generateInterceptorCode(
    target: string,
    targetPath: string,
    interceptors: readonly ResolvedInterceptor[],
    targetExports: readonly string[],
): string {
    const imports: string[] = [];
    const registrations: string[] = [];

    const resolvedInterceptorManagerPath = configResolver.resolveLibRealPath(
        "mage-obsidian/runtime/interceptorManager",
    );
    imports.push(
        `import interceptorManager from ${JSON.stringify(resolvedInterceptorManagerPath)};`,
    );

    imports.push(
        `import * as originalModule from ${JSON.stringify(`/@fs${targetPath}?${KEY_INTERCEPTED}`)};`,
    );

    interceptors.forEach((interceptor, index) => {
        const interceptorVar = `interceptor_${index}`;
        imports.push(
            `import * as ${interceptorVar} from ${JSON.stringify(`/@fs${interceptor.path}`)};`,
        );

        interceptor.methods.forEach((method) => {
            const methodKey = `${target}::${method.targetMethod}`;
            const sortOrder =
                typeof method.sortOrder === "number" && Number.isFinite(method.sortOrder)
                    ? method.sortOrder
                    : 10;
            registrations.push(
                `interceptorManager.addInterceptor(${JSON.stringify(methodKey)}, ${JSON.stringify(interceptor.name)}, ${JSON.stringify(method.type)}, ${interceptorVar}.${method.exportName}, ${sortOrder});`,
            );
        });
    });

    const interceptorCode = `
const targetWrapper = { ...originalModule };
const proxy = interceptorManager.intercept(targetWrapper, ${JSON.stringify(target)}, true);
`;

    const exportsCode = targetExports
        .map((exp) => {
            if (exp === "default") {
                return `export default proxy.default;`;
            }
            return `export const ${exp} = proxy.${exp};`;
        })
        .join("\n");

    return `
${imports.join("\n")}

${registrations.join("\n")}

${interceptorCode}

${exportsCode}
`;
}

function invalidateTheme(themeName?: string): void {
    const resolvedTheme = themeName ?? process.env.CURRENT_THEME;
    if (!resolvedTheme) return;
    interceptorsRegisteredByTheme.delete(resolvedTheme);
    generatedInterceptorsCache.delete(resolvedTheme);
}

export default {
    registerInterceptors,
    generateInterceptors,
    invalidateTheme,
    KEY_INTERCEPTED,
};
