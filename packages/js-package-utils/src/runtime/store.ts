// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { int, strictShape, type Decoder } from "./payload.ts";

export const SITE_CONFIG_ELEMENT_ID = "mage-obsidian-site-config";

export interface SiteCookieConfig {
    domain: string;
    path: string;
    lifetime: number;
    secure: boolean;
    sameSite: string;
}

export interface StoreCurrency {
    code: string;
    precision: number;
    decimalSymbol: string;
    groupSymbol: string;
    groupLength: number;
    pattern: string;
}

export interface StoreConfig {
    version: 1 | 2;
    cookie: SiteCookieConfig;
    websiteId: number;
    storeId: number;
    storeCode: string;
    baseUrl: string;
    locale: string;
    currency: StoreCurrency;
    noCookiesUrl: string;
}

export type SiteConfigV2 = StoreConfig & { version: 2 };

export interface StoreConfigSource {
    getElementById(id: string): { textContent: string | null } | null;
}

const DEFAULT_CURRENCY: StoreCurrency = {
    code: "",
    precision: 2,
    decimalSymbol: ".",
    groupSymbol: ",",
    groupLength: 3,
    pattern: "%s",
};

const exactInt =
    (fallback: number): Decoder<number> =>
    (value) =>
        typeof value === "number" && Number.isInteger(value) ? value : fallback;

const stringOnly =
    (fallback: string): Decoder<string> =>
    (value) =>
        typeof value === "string" ? value : fallback;

const nonEmptyString =
    (fallback: string): Decoder<string> =>
    (value) =>
        typeof value === "string" && value !== "" ? value : fallback;

const positiveInt: Decoder<number> = (value) => {
    const parsed = int(0)(value);
    return parsed > 0 ? parsed : 0;
};

const nonNegativeInt =
    (fallback: number): Decoder<number> =>
    (value) => {
        const parsed = int(fallback)(value);
        return parsed >= 0 ? parsed : fallback;
    };

const strictBoolean: Decoder<boolean> = (value) => value === true;

const decodeVersion = strictShape({
    version: exactInt(0),
});

const decodeCookie = strictShape({
    domain: stringOnly(""),
    path: nonEmptyString("/"),
    lifetime: positiveInt,
    secure: strictBoolean,
    sameSite: nonEmptyString("lax"),
});

const decodeCurrencyV2 = strictShape({
    code: stringOnly(""),
    precision: nonNegativeInt(2),
    decimalSymbol: stringOnly("."),
    groupSymbol: stringOnly(","),
    groupLength: nonNegativeInt(3),
    pattern: nonEmptyString("%s"),
});

const decodeSiteConfigV2 = strictShape({
    version: exactInt(0),
    cookie: decodeCookie,
    websiteId: int(0),
    storeId: int(0),
    storeCode: stringOnly(""),
    baseUrl: stringOnly(""),
    locale: stringOnly(""),
    currency: decodeCurrencyV2,
    noCookiesUrl: stringOnly(""),
});

const decodeSiteConfigV1 = strictShape({
    version: exactInt(0),
    cookie: decodeCookie,
    websiteId: int(0),
    storeId: int(0),
    currency: stringOnly(""),
    noCookiesUrl: stringOnly(""),
});

export function parseStoreConfig(raw: string | null | undefined): StoreConfig | null {
    if (typeof raw !== "string" || raw === "") {
        return null;
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }

    const header = decodeVersion(parsed);
    if (!header) {
        return null;
    }

    if (header.version === 2) {
        const decoded = decodeSiteConfigV2(parsed);
        if (!decoded || !decoded.cookie || !decoded.currency) {
            return null;
        }
        return {
            version: 2,
            cookie: decoded.cookie,
            websiteId: decoded.websiteId,
            storeId: decoded.storeId,
            storeCode: decoded.storeCode,
            baseUrl: decoded.baseUrl,
            locale: decoded.locale,
            currency: decoded.currency,
            noCookiesUrl: decoded.noCookiesUrl,
        };
    }

    if (header.version === 1) {
        const decoded = decodeSiteConfigV1(parsed);
        if (!decoded || !decoded.cookie) {
            return null;
        }
        return {
            version: 1,
            cookie: decoded.cookie,
            websiteId: decoded.websiteId,
            storeId: decoded.storeId,
            storeCode: "",
            baseUrl: "",
            locale: "",
            currency: {
                ...DEFAULT_CURRENCY,
                code: decoded.currency,
            },
            noCookiesUrl: decoded.noCookiesUrl,
        };
    }

    return null;
}

let memoizedStore: StoreConfig | null | undefined;

export function readStoreConfig(
    source: StoreConfigSource | undefined = typeof document !== "undefined" ? document : undefined,
): StoreConfig | null {
    if (!source) {
        return null;
    }
    return parseStoreConfig(source.getElementById(SITE_CONFIG_ELEMENT_ID)?.textContent);
}

export function store(): StoreConfig | null {
    if (memoizedStore === undefined) {
        memoizedStore = readStoreConfig();
    }
    return memoizedStore;
}

export function resetStore(): void {
    memoizedStore = undefined;
}
