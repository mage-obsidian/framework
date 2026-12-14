// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
    findUnhandledComposerAdvisories,
    findUnhandledPnpmAdvisories,
    parseAuditCommandOutput,
    validateAuditExceptions,
} from "../audit-exceptions-check.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "tools/audit-exceptions-check.mjs");

test("repository .github/audit-exceptions.json is valid", () => {
    const content = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, ".github/audit-exceptions.json"), "utf8"),
    );
    const result = validateAuditExceptions(content, "2026-12-13");
    assert.equal(result.valid, true);
    assert.deepEqual(result.errors, []);
});

test("validateAuditExceptions accepts active future entries with non-empty reasons", () => {
    const result = validateAuditExceptions(
        {
            composer: [
                {
                    advisory: "PKSA-1234-5678-9abc",
                    package: "vendor/pkg",
                    reason: "Upstream patch scheduled for next minor",
                    expiresAt: "2026-12-20",
                },
            ],
            pnpm: [
                {
                    advisory: "GHSA-aaaa-bbbb-cccc",
                    package: "some-lib",
                    reason: "Dev-only code path not reachable in bundle",
                    expiresAt: "2026-12-14",
                },
            ],
        },
        "2026-12-13",
    );

    assert.equal(result.valid, true);
    assert.equal(result.composer.length, 1);
    assert.equal(result.pnpm.length, 1);
});

test("validateAuditExceptions rejects missing or whitespace-only reason", () => {
    const missing = validateAuditExceptions(
        {
            composer: [
                {
                    advisory: "PKSA-1111",
                    package: "vendor/pkg",
                    expiresAt: "2026-12-31",
                },
            ],
            pnpm: [
                {
                    advisory: "GHSA-2222-3333-4444",
                    package: "pkg",
                    reason: "   ",
                    expiresAt: "2026-12-31",
                },
            ],
        },
        "2026-12-13",
    );

    assert.equal(missing.valid, false);
    assert.equal(missing.errors.length, 2);
    assert.match(missing.errors[0], /missing or empty "reason"/);
    assert.match(missing.errors[1], /missing or empty "reason"/);
});

test("validateAuditExceptions rejects entries where expiresAt is today UTC or in the past", () => {
    const expiredToday = validateAuditExceptions(
        {
            composer: [
                {
                    advisory: "PKSA-today",
                    package: "vendor/today",
                    reason: "Temporary waiver",
                    expiresAt: "2026-12-13",
                },
            ],
            pnpm: [
                {
                    advisory: "GHSA-past-0000-1111",
                    package: "past-pkg",
                    reason: "Old waiver",
                    expiresAt: "2026-12-12",
                },
            ],
        },
        "2026-12-13",
    );

    assert.equal(expiredToday.valid, false);
    assert.equal(expiredToday.errors.length, 2);
    assert.match(expiredToday.errors[0], /PKSA-today.*expired on 2026-12-13/);
    assert.match(expiredToday.errors[1], /GHSA-past-0000-1111.*expired on 2026-12-12/);
});

test("validateAuditExceptions rejects invalid calendar dates and unknown sections", () => {
    const invalid = validateAuditExceptions(
        {
            composer: [
                {
                    advisory: "PKSA-bad-date",
                    package: "vendor/pkg",
                    reason: "Invalid calendar day",
                    expiresAt: "2026-02-30",
                },
            ],
            pnpm: [],
            npm: [],
        },
        "2026-01-15",
    );

    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.some((err) => err.includes('Unexpected top-level key "npm"')));
    assert.ok(invalid.errors.some((err) => err.includes('invalid "expiresAt" "2026-02-30"')));
});

test("findUnhandledComposerAdvisories filters only matching package and active advisory IDs", () => {
    const report = {
        advisories: {
            "vendor/alpha": [
                {
                    advisoryId: "PKSA-alpha-1",
                    packageName: "vendor/alpha",
                    title: "Alpha issue",
                    cve: "CVE-2026-0001",
                    severity: "high",
                    sources: [{ name: "GitHubRepository", remoteId: "GHSA-1111-2222-3333" }],
                },
            ],
            "vendor/beta": [
                {
                    advisoryId: "PKSA-beta-1",
                    packageName: "vendor/beta",
                    title: "Beta issue",
                    cve: null,
                    severity: "medium",
                    sources: [],
                },
            ],
        },
        abandoned: {
            "vendor/legacy": null,
        },
    };

    const unhandledWithWrongPkg = findUnhandledComposerAdvisories(report, [
        {
            advisory: "PKSA-alpha-1",
            package: "vendor/other",
            reason: "Wrong package",
            expiresAt: "2026-12-31",
        },
    ]);
    assert.equal(unhandledWithWrongPkg.length, 2);

    const unhandledPartial = findUnhandledComposerAdvisories(report, [
        {
            advisory: "GHSA-1111-2222-3333",
            package: "vendor/alpha",
            reason: "Matched via GHSA source ID",
            expiresAt: "2026-12-31",
        },
    ]);
    assert.deepEqual(unhandledPartial, [
        {
            ecosystem: "composer",
            package: "vendor/beta",
            advisory: "PKSA-beta-1",
            severity: "medium",
            title: "Beta issue",
        },
    ]);

    assert.deepEqual(findUnhandledComposerAdvisories({ advisories: [] }, []), []);
});

test("findUnhandledPnpmAdvisories filters matching advisories and reports unexcepted ones", () => {
    const report = {
        advisories: {
            "1090001": {
                id: 1090001,
                module_name: "pkg-one",
                github_advisory_id: "GHSA-aaaa-1111-2222",
                cves: ["CVE-2026-9001"],
                severity: "high",
                title: "Prototype pollution in pkg-one",
            },
            "1090002": {
                id: 1090002,
                module_name: "pkg-two",
                github_advisory_id: "GHSA-bbbb-3333-4444",
                cves: [],
                severity: "moderate",
                title: "ReDoS in pkg-two",
            },
        },
    };

    const remaining = findUnhandledPnpmAdvisories(
        report,
        [
            {
                advisory: "GHSA-aaaa-1111-2222",
                package: "pkg-one",
                reason: "Active waiver",
                expiresAt: "2026-12-31",
            },
        ],
        "packages/js-package-utils",
    );

    assert.deepEqual(remaining, [
        {
            ecosystem: "pnpm:packages/js-package-utils",
            package: "pkg-two",
            advisory: "GHSA-bbbb-3333-4444",
            severity: "moderate",
            title: "ReDoS in pkg-two",
        },
    ]);
});

test("parseAuditCommandOutput handles empty composer skip message and rejects malformed output", () => {
    assert.deepEqual(
        parseAuditCommandOutput("No packages - skipping audit.\n", "", "composer audit"),
        { advisories: {} },
    );
    assert.throws(
        () => parseAuditCommandOutput("not-json", "", "composer audit"),
        /did not return valid JSON/,
    );
});

test("CLI exits 0 on valid exceptions and 1 when an entry is expired or missing reason", () => {
    const tempBase = path.join(REPO_ROOT, ".claude-tmp");
    fs.mkdirSync(tempBase, { recursive: true });
    const workDir = fs.mkdtempSync(path.join(tempBase, "audit-cli-"));

    try {
        const validFile = path.join(workDir, "valid.json");
        fs.writeFileSync(
            validFile,
            JSON.stringify({
                composer: [
                    {
                        advisory: "PKSA-ok",
                        package: "vendor/ok",
                        reason: "Tracked upstream",
                        expiresAt: "2026-12-14",
                    },
                ],
                pnpm: [],
            }),
        );

        const okRun = spawnSync(
            process.execPath,
            [SCRIPT_PATH, "--exceptions", validFile, "--today", "2026-12-13", "--check-only"],
            { encoding: "utf8" },
        );
        assert.equal(okRun.status, 0);
        assert.match(okRun.stdout, /audit-exceptions OK/);

        const expiredRun = spawnSync(
            process.execPath,
            [SCRIPT_PATH, "--exceptions", validFile, "--today", "2026-12-14", "--check-only"],
            { encoding: "utf8" },
        );
        assert.equal(expiredRun.status, 1);
        assert.match(expiredRun.stderr, /PKSA-ok.*expired on 2026-12-14/);
    } finally {
        fs.rmSync(workDir, { recursive: true, force: true });
    }
});
