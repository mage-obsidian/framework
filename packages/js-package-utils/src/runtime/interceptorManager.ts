// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
export type InterceptorType = "before" | "around" | "after";

// Handlers receive the intercepted subject first (Magento plugin parity); the
// remaining shape varies per type, so the tail stays `any[]`.
export type InterceptorHandler = (subject: unknown, ...rest: unknown[]) => unknown;

export interface InterceptorEntry {
    name: string;
    handler: InterceptorHandler;
    sortOrder: number;
}

type InterceptorBuckets = Record<InterceptorType, InterceptorEntry[]>;

const TYPES: readonly InterceptorType[] = ["before", "around", "after"];

function emptyBuckets(): InterceptorBuckets {
    return { before: [], around: [], after: [] };
}

class InterceptorManager {
    // `declare` keeps this type-only (erasable): the runtime field is created by
    // the constructor assignment below, type-stripping emits nothing for this.
    declare interceptors: Record<string, InterceptorBuckets>;

    constructor() {
        this.interceptors = {};
    }

    /**
     * Register an interceptor. `target` is the function/method name to wrap;
     * `name` is a unique id; `sortOrder` controls execution order.
     */
    addInterceptor(
        target: string,
        name: string,
        type: InterceptorType,
        handler: InterceptorHandler,
        sortOrder: number = 10,
    ) {
        if (!this.interceptors[target]) {
            this.interceptors[target] = emptyBuckets();
        }
        if (!TYPES.includes(type)) {
            throw new Error(`Invalid interceptor type: ${type}`);
        }
        this.interceptors[target][type].push({ name, handler, sortOrder });
        this.interceptors[target][type].sort((a, b) => a.sortOrder - b.sortOrder);
    }

    /**
     * Execute the intercepted method chain synchronously.
     *
     * Handlers receive the intercepted module exports as an explicit `subject`
     * first argument (Magento plugin parity): before(subject, ...args),
     * around(subject, proceed, ...args), after(subject, result, ...args).
     * `this` is still bound to the same object, so handlers written against the
     * legacy `this`-based access keep working (arrow functions now have a path
     * to the subject they could not reach via `this`).
     */
    executeSync(
        target: string,
        originalMethod: (...args: unknown[]) => unknown,
        context: unknown,
        ...args: unknown[]
    ): unknown {
        const interceptors = this.interceptors[target] || emptyBuckets();

        for (const interceptor of interceptors.before) {
            const result = interceptor.handler.apply(context, [context, ...args]);
            if (Array.isArray(result)) {
                args = result;
            }
        }

        let methodToExecute = (...currentArgs: unknown[]): unknown => {
            return originalMethod.apply(context, currentArgs);
        };

        if (interceptors.around.length > 0) {
            const aroundInterceptors = [...interceptors.around].reverse();
            for (const interceptor of aroundInterceptors) {
                const next = methodToExecute;
                methodToExecute = (...currentArgs: unknown[]): unknown => {
                    return interceptor.handler.apply(context, [context, next, ...currentArgs]);
                };
            }
        }

        let result = methodToExecute(...args);

        for (const interceptor of interceptors.after) {
            result = interceptor.handler.apply(context, [context, result, ...args]);
        }

        return result;
    }

    /**
     * Execute the intercepted method chain.
     *
     * Same `subject`-first contract as {@link executeSync}: before(subject,
     * ...args), around(subject, proceed, ...args), after(subject, result,
     * ...args), with `this` still bound to the subject for backward compat.
     */
    async execute(
        target: string,
        originalMethod: (...args: unknown[]) => unknown,
        context: unknown,
        ...args: unknown[]
    ): Promise<unknown> {
        const interceptors = this.interceptors[target] || emptyBuckets();

        for (const interceptor of interceptors.before) {
            const result = await interceptor.handler.apply(context, [context, ...args]);
            if (Array.isArray(result)) {
                args = result;
            }
        }

        let methodToExecute = async (...currentArgs: unknown[]): Promise<unknown> => {
            return await originalMethod.apply(context, currentArgs);
        };

        if (interceptors.around.length > 0) {
            const aroundInterceptors = [...interceptors.around].reverse();
            for (const interceptor of aroundInterceptors) {
                const next = methodToExecute;
                methodToExecute = async (...currentArgs: unknown[]): Promise<unknown> => {
                    return await interceptor.handler.apply(context, [
                        context,
                        next,
                        ...currentArgs,
                    ]);
                };
            }
        }

        let result = await methodToExecute(...args);

        for (const interceptor of interceptors.after) {
            result = await interceptor.handler.apply(context, [context, result, ...args]);
        }

        return result;
    }

    intercept<T extends object>(target: T, namespace: string, useAsync: boolean = true): T {
        return new Proxy(target, {
            get: (obj, prop, receiver) => {
                const value: unknown = Reflect.get(obj, prop, receiver);
                if (typeof value === "function") {
                    const fn = (...args: unknown[]): unknown => Reflect.apply(value, obj, args);
                    return (...args: unknown[]): unknown => {
                        const method = useAsync ? this.execute : this.executeSync;
                        return method.call(this, `${namespace}::${String(prop)}`, fn, obj, ...args);
                    };
                }
                return value;
            },
        });
    }
}

export default new InterceptorManager();
