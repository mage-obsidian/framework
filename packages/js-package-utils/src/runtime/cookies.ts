// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import {
    SITE_CONFIG_ELEMENT_ID,
    parseStoreConfig,
    readStoreConfig,
    resetStore,
    store,
    type SiteCookieConfig,
    type StoreConfig,
    type StoreConfigSource,
} from "./store.ts";

export { SITE_CONFIG_ELEMENT_ID, type SiteCookieConfig };

export interface SiteConfig {
    version: 1 | 2;
    cookie: SiteCookieConfig;
    websiteId: number;
    storeId?: number;
    currency?: string;
    noCookiesUrl: string;
}

export interface CookieOptions {
    config?: SiteConfig | StoreConfig | null;
    maxAgeSeconds?: number;
    path?: string;
    domain?: string;
    secure?: boolean;
    sameSite?: string;
    now?: number;
}

type CookieJar = Pick<Document, "cookie">;

const toSiteConfig = (parsed: StoreConfig | null): SiteConfig | null => {
    if (!parsed) {
        return null;
    }
    return {
        version: parsed.version,
        cookie: parsed.cookie,
        websiteId: parsed.websiteId,
        ...(parsed.storeId > 0 ? { storeId: parsed.storeId } : {}),
        ...(parsed.currency.code !== "" ? { currency: parsed.currency.code } : {}),
        noCookiesUrl: parsed.noCookiesUrl,
    };
};

export function parseSiteConfig(raw: string | null | undefined): SiteConfig | null {
    return toSiteConfig(parseStoreConfig(raw));
}

export function readSiteConfig(
    source: StoreConfigSource | undefined = typeof document !== "undefined" ? document : undefined,
): SiteConfig | null {
    return toSiteConfig(readStoreConfig(source));
}

export function siteConfig(): SiteConfig | null {
    return toSiteConfig(store());
}

export function resetSiteConfig(): void {
    resetStore();
}

const attributes = (options: CookieOptions): string[] => {
    const cookie = options.config?.cookie;
    const parts = [`path=${options.path ?? cookie?.path ?? "/"}`];
    const domain = options.domain ?? cookie?.domain;
    if (domain) {
        parts.push(`domain=${domain}`);
    }
    if (options.secure ?? cookie?.secure ?? false) {
        parts.push("secure");
    }
    parts.push(`samesite=${options.sameSite ?? cookie?.sameSite ?? "lax"}`);
    return parts;
};

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
    const head = [`${name}=${encodeURIComponent(value)}`];
    if (options.maxAgeSeconds !== undefined) {
        const now = options.now ?? Date.now();
        head.push(`max-age=${options.maxAgeSeconds}`);
        head.push(`expires=${new Date(now + options.maxAgeSeconds * 1000).toUTCString()}`);
    }
    return [...head, ...attributes(options)].join("; ");
}

export function writeCookie(
    name: string,
    value: string,
    options: CookieOptions = {},
    jar: CookieJar | undefined = typeof document !== "undefined" ? document : undefined,
): void {
    if (!jar) {
        return;
    }
    jar.cookie = serializeCookie(name, value, { config: siteConfig(), ...options });
}

export function deleteCookie(
    name: string,
    options: CookieOptions = {},
    jar: CookieJar | undefined = typeof document !== "undefined" ? document : undefined,
): void {
    if (!jar) {
        return;
    }
    const merged = { config: siteConfig(), ...options };
    const expire = (target: CookieOptions): void => {
        jar.cookie = [
            `${name}=`,
            "max-age=0",
            "expires=Thu, 01 Jan 1970 00:00:00 GMT",
            ...attributes(target),
        ].join("; ");
    };
    expire(merged);
    if (merged.config?.cookie?.domain) {
        expire({
            ...merged,
            config: { ...merged.config, cookie: { ...merged.config.cookie, domain: "" } },
        });
    }
}

const PROBE = "mage-obsidian-cookie-probe";

export function cookiesWork(
    jar: CookieJar | undefined = typeof document !== "undefined" ? document : undefined,
    nav: Pick<Navigator, "cookieEnabled"> | undefined = typeof navigator !== "undefined"
        ? navigator
        : undefined,
): boolean {
    if (!jar || nav?.cookieEnabled === false) {
        return false;
    }
    jar.cookie = `${PROBE}=1; path=/; samesite=lax`;
    const kept = jar.cookie.split(";").some((pair) => pair.trim().startsWith(`${PROBE}=`));
    jar.cookie = `${PROBE}=; max-age=0; path=/; samesite=lax`;
    return kept;
}

export interface RequireCookiesDeps {
    jar?: CookieJar;
    nav?: Pick<Navigator, "cookieEnabled">;
    config?: SiteConfig | StoreConfig | null;
    navigate?: (url: string) => void;
}

export function requireCookies(deps: RequireCookiesDeps = {}): boolean {
    if (cookiesWork(deps.jar, deps.nav)) {
        return true;
    }
    const url = (deps.config === undefined ? siteConfig() : deps.config)?.noCookiesUrl ?? "";
    if (url === "") {
        return true;
    }
    (deps.navigate ?? ((target: string) => window.location.assign(target)))(url);
    return false;
}
