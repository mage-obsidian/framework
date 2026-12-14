// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const GHSA_PATTERN = /GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/i;
const ALLOWED_SECTIONS = new Set(["composer", "pnpm"]);

function isPlainObject(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function isValidIsoCalendarDate(value) {
    if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
        return false;
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function getTodayUtc(now = new Date()) {
    return now.toISOString().slice(0, 10);
}

export function validateAuditExceptions(data, todayUtc = getTodayUtc()) {
    const errors = [];

    if (!isValidIsoCalendarDate(todayUtc)) {
        errors.push(`Invalid reference UTC date "${String(todayUtc)}" (expected YYYY-MM-DD).`);
        return { valid: false, errors, composer: [], pnpm: [] };
    }

    if (!isPlainObject(data)) {
        errors.push("Audit exceptions root must be a JSON object with 'composer' and 'pnpm' arrays.");
        return { valid: false, errors, composer: [], pnpm: [] };
    }

    for (const key of Object.keys(data)) {
        if (!ALLOWED_SECTIONS.has(key)) {
            errors.push(`Unexpected top-level key "${key}" in audit exceptions.`);
        }
    }

    const normalized = { composer: [], pnpm: [] };

    for (const section of ["composer", "pnpm"]) {
        const list = data[section];
        if (!Array.isArray(list)) {
            errors.push(`Section "${section}" must be an array.`);
            continue;
        }

        list.forEach((entry, index) => {
            const label = `${section}[${index}]`;
            if (!isPlainObject(entry)) {
                errors.push(`${label}: entry must be an object.`);
                return;
            }

            const advisory = typeof entry.advisory === "string" ? entry.advisory.trim() : "";
            const pkg = typeof entry.package === "string" ? entry.package.trim() : "";
            const reason = typeof entry.reason === "string" ? entry.reason.trim() : "";
            const expiresAt = typeof entry.expiresAt === "string" ? entry.expiresAt.trim() : "";

            if (!advisory) {
                errors.push(`${label}: missing or empty "advisory".`);
            }
            if (!pkg) {
                errors.push(`${label}${advisory ? ` (${advisory})` : ""}: missing or empty "package".`);
            }
            if (!reason) {
                errors.push(
                    `${label}${advisory ? ` (${advisory})` : ""}: missing or empty "reason".`,
                );
            }
            if (!expiresAt || !isValidIsoCalendarDate(expiresAt)) {
                errors.push(
                    `${label}${advisory ? ` (${advisory})` : ""}: invalid "expiresAt" "${String(entry.expiresAt ?? "")}" (expected YYYY-MM-DD).`,
                );
            } else if (expiresAt <= todayUtc) {
                errors.push(
                    `${label}: exception for advisory "${advisory || "unknown"}" on package "${pkg || "unknown"}" expired on ${expiresAt} (today UTC is ${todayUtc}).`,
                );
            }

            if (advisory && pkg && reason && isValidIsoCalendarDate(expiresAt) && expiresAt > todayUtc) {
                normalized[section].push({
                    advisory,
                    package: pkg,
                    reason,
                    expiresAt,
                });
            }
        });
    }

    return {
        valid: errors.length === 0,
        errors,
        composer: normalized.composer,
        pnpm: normalized.pnpm,
    };
}

function collectComposerIds(item) {
    const ids = new Set();
    if (typeof item.advisoryId === "string" && item.advisoryId.trim()) {
        ids.add(item.advisoryId.trim());
    }
    if (typeof item.cve === "string" && item.cve.trim()) {
        ids.add(item.cve.trim());
    }
    if (Array.isArray(item.sources)) {
        for (const src of item.sources) {
            if (isPlainObject(src) && typeof src.remoteId === "string" && src.remoteId.trim()) {
                ids.add(src.remoteId.trim());
            }
        }
    }
    if (typeof item.link === "string") {
        const ghsaMatch = item.link.match(GHSA_PATTERN);
        if (ghsaMatch) {
            ids.add(ghsaMatch[0]);
        }
    }
    return ids;
}

export function findUnhandledComposerAdvisories(report, activeComposerExceptions = []) {
    if (!isPlainObject(report)) {
        throw new Error("Composer audit report must be a JSON object.");
    }

    const advisoriesNode = report.advisories;
    if (!advisoriesNode || (Array.isArray(advisoriesNode) && advisoriesNode.length === 0)) {
        return [];
    }

    const pairs = [];
    if (Array.isArray(advisoriesNode)) {
        for (const item of advisoriesNode) {
            if (isPlainObject(item)) {
                pairs.push([String(item.packageName ?? ""), item]);
            }
        }
    } else if (isPlainObject(advisoriesNode)) {
        for (const [pkgKey, list] of Object.entries(advisoriesNode)) {
            if (Array.isArray(list)) {
                for (const item of list) {
                    if (isPlainObject(item)) {
                        pairs.push([String(item.packageName ?? pkgKey), item]);
                    }
                }
            }
        }
    }

    const unhandled = [];
    for (const [pkgName, item] of pairs) {
        const ids = collectComposerIds(item);
        const covered = activeComposerExceptions.some(
            (exc) => exc.package === pkgName && ids.has(exc.advisory),
        );
        if (!covered) {
            unhandled.push({
                ecosystem: "composer",
                package: pkgName || "unknown",
                advisory: String(item.advisoryId ?? item.cve ?? [...ids][0] ?? "unknown"),
                severity: String(item.severity ?? "unknown"),
                title: String(item.title ?? ""),
            });
        }
    }

    return unhandled;
}

function collectPnpmIds(item) {
    const ids = new Set();
    if (typeof item.github_advisory_id === "string" && item.github_advisory_id.trim()) {
        ids.add(item.github_advisory_id.trim());
    }
    if (item.id !== undefined && item.id !== null && String(item.id).trim()) {
        ids.add(String(item.id).trim());
    }
    if (item.source !== undefined && item.source !== null && String(item.source).trim()) {
        ids.add(String(item.source).trim());
    }
    if (Array.isArray(item.cves)) {
        for (const cve of item.cves) {
            if (typeof cve === "string" && cve.trim()) {
                ids.add(cve.trim());
            }
        }
    }
    if (typeof item.url === "string") {
        const ghsaMatch = item.url.match(GHSA_PATTERN);
        if (ghsaMatch) {
            ids.add(ghsaMatch[0]);
        }
    }
    return ids;
}

export function findUnhandledPnpmAdvisories(report, activePnpmExceptions = [], scopeLabel = "") {
    if (!isPlainObject(report)) {
        throw new Error("pnpm audit report must be a JSON object.");
    }

    const unhandled = [];

    if (isPlainObject(report.advisories)) {
        for (const item of Object.values(report.advisories)) {
            if (!isPlainObject(item)) {
                continue;
            }
            const pkgName = String(item.module_name ?? item.name ?? "");
            const ids = collectPnpmIds(item);
            const covered = activePnpmExceptions.some(
                (exc) => exc.package === pkgName && ids.has(exc.advisory),
            );
            if (!covered) {
                unhandled.push({
                    ecosystem: scopeLabel ? `pnpm:${scopeLabel}` : "pnpm",
                    package: pkgName || "unknown",
                    advisory: String(
                        item.github_advisory_id ??
                            (Array.isArray(item.cves) && item.cves[0]) ??
                            item.id ??
                            [...ids][0] ??
                            "unknown",
                    ),
                    severity: String(item.severity ?? "unknown"),
                    title: String(item.title ?? ""),
                });
            }
        }
        return unhandled;
    }

    if (isPlainObject(report.vulnerabilities)) {
        for (const [pkgKey, vuln] of Object.entries(report.vulnerabilities)) {
            if (!isPlainObject(vuln) || !Array.isArray(vuln.via)) {
                continue;
            }
            for (const viaItem of vuln.via) {
                if (!isPlainObject(viaItem)) {
                    continue;
                }
                const pkgName = String(viaItem.name ?? vuln.name ?? pkgKey);
                const ids = collectPnpmIds(viaItem);
                const covered = activePnpmExceptions.some(
                    (exc) => exc.package === pkgName && ids.has(exc.advisory),
                );
                if (!covered) {
                    const urlMatch =
                        typeof viaItem.url === "string" ? viaItem.url.match(GHSA_PATTERN) : null;
                    unhandled.push({
                        ecosystem: scopeLabel ? `pnpm:${scopeLabel}` : "pnpm",
                        package: pkgName || "unknown",
                        advisory: String(
                            (urlMatch && urlMatch[0]) ?? viaItem.source ?? [...ids][0] ?? "unknown",
                        ),
                        severity: String(viaItem.severity ?? vuln.severity ?? "unknown"),
                        title: String(viaItem.title ?? ""),
                    });
                }
            }
        }
    }

    return unhandled;
}

export function parseAuditCommandOutput(stdout, stderr, commandLabel) {
    const trimmed = String(stdout ?? "").trim();
    if (trimmed === "No packages - skipping audit.") {
        return { advisories: {} };
    }
    if (!trimmed) {
        throw new Error(
            `${commandLabel} produced no JSON output.${stderr ? ` stderr: ${String(stderr).trim()}` : ""}`,
        );
    }
    try {
        return JSON.parse(trimmed);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(
            `${commandLabel} did not return valid JSON (${reason}). Output: ${trimmed.slice(0, 400)}`,
        );
    }
}

function executeAuditCommand(command, args, cwd) {
    const result = spawnSync(command, args, {
        cwd,
        encoding: "utf8",
        shell: false,
        maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) {
        throw result.error;
    }
    return parseAuditCommandOutput(
        result.stdout,
        result.stderr,
        `${command} ${args.join(" ")} (in ${cwd})`,
    );
}

export function parseCliArgs(argv, repoRoot) {
    const options = {
        exceptionsPath: path.join(repoRoot, ".github/audit-exceptions.json"),
        todayUtc: getTodayUtc(),
        checkOnly: false,
        composerDirs: [],
        pnpmDirs: [],
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "--exceptions" && argv[i + 1]) {
            options.exceptionsPath = path.resolve(argv[++i]);
        } else if (arg === "--today" && argv[i + 1]) {
            options.todayUtc = argv[++i];
        } else if (arg === "--check-only") {
            options.checkOnly = true;
        } else if (arg === "--composer") {
            const next = argv[i + 1];
            if (next && !next.startsWith("--")) {
                options.composerDirs.push(path.resolve(repoRoot, argv[++i]));
            } else {
                options.composerDirs.push(repoRoot);
            }
        } else if (arg === "--pnpm" && argv[i + 1]) {
            options.pnpmDirs.push(path.resolve(repoRoot, argv[++i]));
        } else {
            throw new Error(`Unknown or incomplete argument: ${arg}`);
        }
    }

    return options;
}

export function runAuditCheck(argv = process.argv.slice(2), io = { stderr: console.error, stdout: console.log }) {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    let options;
    try {
        options = parseCliArgs(argv, repoRoot);
    } catch (error) {
        io.stderr(error instanceof Error ? error.message : String(error));
        return 1;
    }

    if (!fs.existsSync(options.exceptionsPath)) {
        io.stderr(`Audit exceptions file not found: ${options.exceptionsPath}`);
        return 1;
    }

    let rawData;
    try {
        rawData = JSON.parse(fs.readFileSync(options.exceptionsPath, "utf8"));
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        io.stderr(`Invalid JSON in ${options.exceptionsPath}: ${message}`);
        return 1;
    }

    const validation = validateAuditExceptions(rawData, options.todayUtc);
    if (!validation.valid) {
        for (const err of validation.errors) {
            io.stderr(`audit-exceptions error: ${err}`);
        }
        return 1;
    }

    if (
        options.checkOnly ||
        (options.composerDirs.length === 0 && options.pnpmDirs.length === 0)
    ) {
        io.stdout(
            `audit-exceptions OK (${validation.composer.length} composer, ${validation.pnpm.length} pnpm active)`,
        );
        return 0;
    }

    const unhandled = [];
    try {
        for (const composerDir of options.composerDirs) {
            const report = executeAuditCommand(
                "composer",
                ["audit", "--locked", "--format=json"],
                composerDir,
            );
            unhandled.push(...findUnhandledComposerAdvisories(report, validation.composer));
        }

        for (const pnpmDir of options.pnpmDirs) {
            const label = path.relative(repoRoot, pnpmDir) || ".";
            const report = executeAuditCommand("pnpm", ["audit", "--prod", "--json"], pnpmDir);
            unhandled.push(...findUnhandledPnpmAdvisories(report, validation.pnpm, label));
        }
    } catch (error) {
        io.stderr(error instanceof Error ? error.message : String(error));
        return 1;
    }

    if (unhandled.length > 0) {
        for (const item of unhandled) {
            io.stderr(
                `Unhandled vulnerability [${item.ecosystem}] ${item.package}: ${item.advisory} (${item.severity})${item.title ? ` - ${item.title}` : ""}`,
            );
        }
        return 1;
    }

    io.stdout(
        `Dependency audits OK (${options.composerDirs.length} composer, ${options.pnpmDirs.length} pnpm lockfiles clean)`,
    );
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exitCode = runAuditCheck();
}
