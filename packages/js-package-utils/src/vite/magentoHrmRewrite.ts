// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import moduleResolver from "../core/moduleResolver.ts";

interface MiddlewareRequest {
    url?: string;
}

interface MiddlewareResponse {
    setHeader(name: string, value: string): void;
}

interface MiddlewareServer {
    middlewares: {
        use(fn: (req: MiddlewareRequest, res: MiddlewareResponse, next: () => void) => void): void;
    };
}

export function matchComponentKey(url: string, keys: string[]): string | undefined {
    const pathname = url.split(/[?#]/, 1)[0];
    if (
        !pathname ||
        pathname.startsWith("/@fs/") ||
        pathname.startsWith("/@vite/") ||
        pathname.startsWith("/@id/")
    ) {
        return undefined;
    }

    const withoutExt = pathname.replace(/\.[^./]+$/, "");
    let bestMatch: string | undefined;

    for (const key of keys) {
        const suffix = `/${key}`;
        const matched =
            pathname === key ||
            pathname.endsWith(suffix) ||
            withoutExt === key ||
            withoutExt.endsWith(suffix);

        if (matched && (!bestMatch || key.length > bestMatch.length)) {
            bestMatch = key;
        }
    }

    return bestMatch;
}

export default () => {
    return {
        name: "handle-magento-routes-middleware",
        configureServer(server: MiddlewareServer) {
            server.middlewares.use((req, res, next) => {
                const url = req.url;
                if (!url) {
                    next();
                    return;
                }

                const components = moduleResolver.getAllJsVueFilesWithInheritanceCached();
                const matchedKey = matchComponentKey(url, Object.keys(components));

                if (matchedKey) {
                    const filePath = components[matchedKey];
                    let suffix;
                    if (matchedKey === "lib/vue") {
                        suffix = "/";
                    } else if (matchedKey.startsWith("lib/")) {
                        suffix = "/@fs";
                        const fileExtension = filePath.split(".").pop();
                        let mimeType = "application/node";
                        if (
                            fileExtension === "cjs" ||
                            fileExtension === "mjs" ||
                            fileExtension === "js"
                        )
                            mimeType = "application/javascript";
                        if (fileExtension === "css") mimeType = "text/css";
                        if (fileExtension === "json") mimeType = "application/json";
                        if (fileExtension === "html") mimeType = "text/html";

                        res.setHeader("Content-Type", mimeType);
                    } else {
                        suffix = "/@fs";
                    }
                    const queryIndex = url.indexOf("?");
                    const query = queryIndex === -1 ? "" : url.slice(queryIndex);
                    req.url = `${suffix}${filePath}${query}`;
                    next();
                } else {
                    next();
                }
            });
        },
    };
};
