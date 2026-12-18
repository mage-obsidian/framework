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
    targetPath: string;
    interceptors: ResolvedInterceptor[];
    source: string;
}

interface ModuleExports {
    names: Set<string>;
    reexportsAll: boolean;
}

interface ParsedInterceptorExport {
    type: InterceptorType;
    method: string;
}

const interceptorsRegisteredByTheme = new Map<string, Record<string, InterceptorConfig[]>>();
const generatedInterceptorsCache = new Map<string, Record<string, GeneratedInterceptorEntry>>();
export const KEY_INTERCEPTED = "originalIntercepted";

const INTERCEPTOR_TYPES: readonly InterceptorType[] = ["before", "around", "after"];
const STAR_REEXPORT = /^export\s*\*\s*from/;

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseInterceptorConfig(name: string, value: unknown): InterceptorConfig | null {
    if (!isRecord(value)) return null;
    if (typeof value.target !== "string" || typeof value.interceptor !== "string") return null;
    return {
        name: typeof value.name === "string" ? value.name : name,
        target: value.target,
        interceptor: value.interceptor,
        sortOrder: typeof value.sortOrder === "number" ? value.sortOrder : undefined,
        active: typeof value.active === "boolean" ? value.active : undefined,
    };
}

function isModuleIdentifier(identifier: string): boolean {
    const [moduleName, relativePath, ...rest] = identifier.split("::");
    return Boolean(moduleName) && Boolean(relativePath) && rest.length === 0;
}

function resolvePathFromMap(identifier: string, fileMap: Record<string, string>): string | null {
    if (!isModuleIdentifier(identifier)) return null;
    const [moduleName, relativePath] = identifier.split("::");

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
        const interceptorDefinition = parseInterceptorConfig(interceptorName, rawDefinition);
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
            .sort((a, b) => (a.sortOrder ?? 10) - (b.sortOrder ?? 10));

        if (plugins.length > 0) {
            result[target] = plugins;
        }
    }

    interceptorsRegisteredByTheme.set(themeName, result);
    return result;
}

function fail(message: string): never {
    throw new Error(`[mage-obsidian:interceptors] ${message}`);
}

function maskStringsAndComments(source: string): string {
    const chars = Array.from(source);
    const len = chars.length;
    let i = 0;

    const blankRange = (start: number, end: number): void => {
        for (let k = start; k < end; k += 1) {
            if (chars[k] !== "\n" && chars[k] !== "\r") {
                chars[k] = " ";
            }
        }
    };

    const scanTemplate = (): void => {
        const start = i;
        i += 1;
        while (i < len) {
            if (chars[i] === "\\") {
                blankRange(start, Math.min(len, i + 2));
                i += 2;
                continue;
            }
            if (chars[i] === "`") {
                blankRange(start, i + 1);
                i += 1;
                return;
            }
            if (chars[i] === "$" && chars[i + 1] === "{") {
                blankRange(start, i + 2);
                i += 2;
                let exprDepth = 1;
                while (i < len && exprDepth > 0) {
                    if (chars[i] === "'" || chars[i] === '"') {
                        scanQuoted(chars[i]);
                        continue;
                    }
                    if (chars[i] === "`") {
                        scanTemplate();
                        continue;
                    }
                    if (chars[i] === "/" && chars[i + 1] === "/") {
                        scanLineComment();
                        continue;
                    }
                    if (chars[i] === "/" && chars[i + 1] === "*") {
                        scanBlockComment();
                        continue;
                    }
                    if (chars[i] === "{") {
                        exprDepth += 1;
                    } else if (chars[i] === "}") {
                        exprDepth -= 1;
                        if (exprDepth === 0) {
                            chars[i] = " ";
                            i += 1;
                            break;
                        }
                    }
                    i += 1;
                }
                continue;
            }
            chars[i] = chars[i] === "\n" || chars[i] === "\r" ? chars[i] : " ";
            i += 1;
        }
    };

    const scanQuoted = (quote: string): void => {
        const start = i;
        i += 1;
        while (i < len) {
            if (chars[i] === "\\") {
                i += 2;
                continue;
            }
            if (chars[i] === quote) {
                i += 1;
                break;
            }
            i += 1;
        }
        blankRange(start, i);
    };

    const scanLineComment = (): void => {
        const start = i;
        i += 2;
        while (i < len && chars[i] !== "\n") {
            i += 1;
        }
        blankRange(start, i);
    };

    const scanBlockComment = (): void => {
        const start = i;
        i += 2;
        while (i < len && !(chars[i] === "*" && chars[i + 1] === "/")) {
            i += 1;
        }
        if (i < len) {
            i += 2;
        }
        blankRange(start, i);
    };

    while (i < len) {
        const ch = chars[i];
        if (ch === "'" || ch === '"') {
            scanQuoted(ch);
        } else if (ch === "`") {
            scanTemplate();
        } else if (ch === "/" && chars[i + 1] === "/") {
            scanLineComment();
        } else if (ch === "/" && chars[i + 1] === "*") {
            scanBlockComment();
        } else {
            i += 1;
        }
    }

    return chars.join("");
}

const STATEMENT_STARTERS = new Set([
    "export",
    "import",
    "const",
    "let",
    "var",
    "function",
    "class",
    "interface",
    "type",
    "enum",
    "async",
    "default",
]);

function extractPatternIdentifiers(pattern: string, target: Set<string>): void {
    let idx = 0;
    const len = pattern.length;

    const skipWs = (): void => {
        while (idx < len && /\s/.test(pattern[idx])) idx += 1;
    };

    const skipDefaultInitializer = (): void => {
        let depth = 0;
        while (idx < len) {
            const c = pattern[idx];
            if (c === "(" || c === "[" || c === "{") depth += 1;
            else if (c === ")" || c === "]" || c === "}") {
                if (depth === 0) return;
                depth -= 1;
            } else if (c === "," && depth === 0) {
                return;
            }
            idx += 1;
        }
    };

    const parseBinding = (): void => {
        skipWs();
        if (idx >= len) return;
        if (pattern.startsWith("...", idx)) {
            idx += 3;
            skipWs();
        }
        const ch = pattern[idx];
        if (ch === "{") {
            idx += 1;
            while (idx < len) {
                skipWs();
                if (pattern[idx] === "}") {
                    idx += 1;
                    break;
                }
                if (pattern.startsWith("...", idx)) {
                    idx += 3;
                    parseBinding();
                } else {
                    const keyMatch = /^[A-Za-z_$][\w$]*/.exec(pattern.slice(idx));
                    if (!keyMatch) {
                        idx += 1;
                        continue;
                    }
                    idx += keyMatch[0].length;
                    skipWs();
                    if (pattern[idx] === ":") {
                        idx += 1;
                        parseBinding();
                    } else {
                        target.add(keyMatch[0]);
                    }
                }
                skipWs();
                if (pattern[idx] === "=") {
                    idx += 1;
                    skipDefaultInitializer();
                }
                skipWs();
                if (pattern[idx] === ",") idx += 1;
            }
        } else if (ch === "[") {
            idx += 1;
            while (idx < len) {
                skipWs();
                if (pattern[idx] === "]") {
                    idx += 1;
                    break;
                }
                if (pattern[idx] === ",") {
                    idx += 1;
                    continue;
                }
                parseBinding();
                skipWs();
                if (pattern[idx] === "=") {
                    idx += 1;
                    skipDefaultInitializer();
                }
                skipWs();
                if (pattern[idx] === ",") idx += 1;
            }
        } else {
            const idMatch = /^[A-Za-z_$][\w$]*/.exec(pattern.slice(idx));
            if (idMatch) {
                target.add(idMatch[0]);
                idx += idMatch[0].length;
            }
        }
    };

    parseBinding();
}

function scanExportedVariablesAndLists(source: string): {
    variableNames: Set<string>;
    hasNamedBraceExports: boolean;
    braceExportNames: Set<string>;
} {
    const masked = maskStringsAndComments(source);
    const variableNames = new Set<string>();
    const braceExportNames = new Set<string>();
    let hasNamedBraceExports = false;

    const len = masked.length;
    let i = 0;
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;

    const isWordBoundary = (pos: number): boolean =>
        pos < 0 || pos >= len || !/[\w$]/.test(masked[pos]);

    const skipWs = (): void => {
        while (i < len && /\s/.test(masked[i])) i += 1;
    };

    const readBalanced = (open: string, close: string): string => {
        const start = i;
        let depth = 0;
        while (i < len) {
            if (masked[i] === open) depth += 1;
            else if (masked[i] === close) {
                depth -= 1;
                if (depth === 0) {
                    i += 1;
                    return masked.slice(start, i);
                }
            }
            i += 1;
        }
        return masked.slice(start, i);
    };

    while (i < len) {
        const ch = masked[i];
        if (ch === "{") {
            braceDepth += 1;
            i += 1;
            continue;
        }
        if (ch === "}") {
            braceDepth = Math.max(0, braceDepth - 1);
            i += 1;
            continue;
        }
        if (ch === "(") {
            parenDepth += 1;
            i += 1;
            continue;
        }
        if (ch === ")") {
            parenDepth = Math.max(0, parenDepth - 1);
            i += 1;
            continue;
        }
        if (ch === "[") {
            bracketDepth += 1;
            i += 1;
            continue;
        }
        if (ch === "]") {
            bracketDepth = Math.max(0, bracketDepth - 1);
            i += 1;
            continue;
        }

        if (
            braceDepth === 0 &&
            parenDepth === 0 &&
            bracketDepth === 0 &&
            masked.startsWith("export", i) &&
            isWordBoundary(i - 1) &&
            isWordBoundary(i + 6)
        ) {
            i += 6;
            skipWs();

            if (masked.startsWith("type", i) && isWordBoundary(i + 4)) {
                const afterType = i + 4;
                let probe = afterType;
                while (probe < len && /\s/.test(masked[probe])) probe += 1;
                if (masked[probe] === "{") {
                    i = probe;
                    readBalanced("{", "}");
                    continue;
                }
            }

            if (masked[i] === "{") {
                hasNamedBraceExports = true;
                const block = readBalanced("{", "}");
                const inner = block.slice(1, -1);
                for (const rawSpec of inner.split(",")) {
                    const spec = rawSpec.trim();
                    if (!spec) continue;
                    const tokens = spec.split(/\s+/);
                    if (tokens.length === 1) {
                        braceExportNames.add(tokens[0]);
                    } else if (tokens.length === 3 && tokens[1] === "as") {
                        braceExportNames.add(tokens[2]);
                    } else if (tokens.length === 2 && tokens[0] === "type") {
                        continue;
                    } else if (tokens.length === 4 && tokens[0] === "type" && tokens[2] === "as") {
                        continue;
                    }
                }
                continue;
            }

            const declMatch = /^(?:const|let|var)\b/.exec(masked.slice(i));
            if (declMatch) {
                i += declMatch[0].length;
                while (i < len) {
                    skipWs();
                    if (masked[i] === "{" || masked[i] === "[") {
                        const open = masked[i];
                        const close = open === "{" ? "}" : "]";
                        const pattern = readBalanced(open, close);
                        extractPatternIdentifiers(pattern, variableNames);
                    } else {
                        const idMatch = /^[A-Za-z_$][\w$]*/.exec(masked.slice(i));
                        if (!idMatch) break;
                        variableNames.add(idMatch[0]);
                        i += idMatch[0].length;
                    }

                    skipWs();
                    if (masked[i] === "!" && masked[i + 1] === ":") {
                        i += 1;
                    }
                    if (masked[i] === ":") {
                        i += 1;
                        let tParen = 0;
                        let tBracket = 0;
                        let tBrace = 0;
                        let tAngle = 0;
                        while (i < len) {
                            const tc = masked[i];
                            if (tc === "=" && masked[i + 1] === ">") {
                                i += 2;
                                continue;
                            }
                            if (
                                tParen === 0 &&
                                tBracket === 0 &&
                                tBrace === 0 &&
                                tAngle === 0 &&
                                (tc === "=" || tc === "," || tc === ";")
                            ) {
                                break;
                            }
                            if (tc === "(") tParen += 1;
                            else if (tc === ")") tParen = Math.max(0, tParen - 1);
                            else if (tc === "[") tBracket += 1;
                            else if (tc === "]") tBracket = Math.max(0, tBracket - 1);
                            else if (tc === "{") tBrace += 1;
                            else if (tc === "}") tBrace = Math.max(0, tBrace - 1);
                            else if (tc === "<") tAngle += 1;
                            else if (tc === ">") tAngle = Math.max(0, tAngle - 1);
                            i += 1;
                        }
                    }

                    skipWs();
                    if (masked[i] === "=") {
                        i += 1;
                        let eParen = 0;
                        let eBracket = 0;
                        let eBrace = 0;
                        while (i < len) {
                            const ec = masked[i];
                            if (eParen === 0 && eBracket === 0 && eBrace === 0) {
                                if (ec === "," || ec === ";") {
                                    break;
                                }
                                if (ec === "\n") {
                                    const nextLineMatch = /^\s*([A-Za-z_$][\w$]*)/.exec(
                                        masked.slice(i + 1),
                                    );
                                    if (nextLineMatch && STATEMENT_STARTERS.has(nextLineMatch[1])) {
                                        break;
                                    }
                                }
                            }
                            if (ec === "(") eParen += 1;
                            else if (ec === ")") eParen = Math.max(0, eParen - 1);
                            else if (ec === "[") eBracket += 1;
                            else if (ec === "]") eBracket = Math.max(0, eBracket - 1);
                            else if (ec === "{") eBrace += 1;
                            else if (ec === "}") eBrace = Math.max(0, eBrace - 1);
                            i += 1;
                        }
                    }

                    skipWs();
                    if (masked[i] === ",") {
                        i += 1;
                        continue;
                    }
                    if (masked[i] === ";") {
                        i += 1;
                    }
                    break;
                }
                continue;
            }
        }

        i += 1;
    }

    return { variableNames, hasNamedBraceExports, braceExportNames };
}

async function readExports(filePath: string): Promise<ModuleExports> {
    await init;
    const source = fs.readFileSync(filePath, "utf-8");
    let lexed: ReturnType<typeof parse>;
    try {
        lexed = parse(source, filePath);
    } catch (error) {
        fail(`cannot read the exports of ${filePath}: ${errorMessage(error)}`);
    }
    const [imports, exports] = lexed;
    const masked = maskStringsAndComments(source);
    const names = new Set<string>();

    for (let idx = 0; idx < exports.length; idx += 1) {
        const current = exports[idx];
        const next = exports[idx + 1];
        if (current.n === "type" && next) {
            const between = masked.slice(current.e, next.s);
            if (!/[,;{}]/.test(between)) {
                idx += 1;
                continue;
            }
        }
        names.add(current.n);
    }

    const scanned = scanExportedVariablesAndLists(source);
    for (const varName of scanned.variableNames) {
        names.add(varName);
    }
    if (scanned.hasNamedBraceExports) {
        for (const braceName of scanned.braceExportNames) {
            names.add(braceName);
        }
    }

    return {
        names,
        reexportsAll: imports.some((entry) => STAR_REEXPORT.test(source.slice(entry.ss, entry.s))),
    };
}

function isVueComponent(filePath: string): boolean {
    return path.extname(filePath) === ".vue";
}

function parseInterceptorExport(exportName: string): ParsedInterceptorExport | null {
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

function missingExportMessage(
    interceptorConfig: InterceptorConfig,
    exportName: string,
    method: string,
    target: string,
    targetExports: ModuleExports,
): string {
    const starHint = targetExports.reexportsAll
        ? ` Its "export * from" re-exports cannot be checked statically: export "${lowerFirst(method)}" from the target itself.`
        : "";
    return (
        `Interceptor "${interceptorConfig.name}" (${interceptorConfig.interceptor}) exports "${exportName}", ` +
        `but ${target} does not export "${lowerFirst(method)}".${starHint}`
    );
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
        if (!isModuleIdentifier(target)) {
            const names = plugins.map((plugin) => `"${plugin.name}"`).join(", ");
            fail(
                `Interceptor ${names} targets "${target}", which is not a Vendor_Module::path identifier. ` +
                    `Only .js and .ts modules addressed as Vendor_Module::path can be intercepted; aliased and bare imports are not supported.`,
            );
        }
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
        const validInterceptors: ResolvedInterceptor[] = [];

        for (const interceptorConfig of plugins) {
            if (!isModuleIdentifier(interceptorConfig.interceptor)) {
                fail(
                    `Interceptor "${interceptorConfig.name}" points to "${interceptorConfig.interceptor}", ` +
                        `which is not a Vendor_Module::path identifier. Interceptors must be .js or .ts modules addressed as Vendor_Module::path.`,
                );
            }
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

            const methods: InterceptorMethodRecord[] = [];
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
    interceptors: readonly ResolvedInterceptor[],
    interceptedMethods: ReadonlySet<string>,
    targetHasDefault: boolean,
): string {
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
            const sortOrder =
                typeof method.sortOrder === "number" && Number.isFinite(method.sortOrder)
                    ? method.sortOrder
                    : 10;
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
