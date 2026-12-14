<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo;

use Throwable;

final class ReleaseLine
{
    public const array ALLOWED_STATUSES = ['planned', 'in_progress', 'merged', 'dropped'];

    public const array CLOSED_STATUSES = ['merged', 'dropped'];

    public static function lineFromVersion(string $version): ?string
    {
        if (preg_match('/^(\d+\.\d+)\.\d+$/', $version, $matches) !== 1) {
            return null;
        }

        return $matches[1];
    }

    public static function branchViolation(string $version, string $branch, ?string $manifestDir = null): ?string
    {
        $line = self::lineFromVersion($version);
        if ($line === null) {
            return sprintf('"%s" is not a valid X.Y.Z version', $version);
        }

        $baseBranch = 'master';
        $integrationBranch = 'release/' . $line;

        if ($manifestDir !== null && $manifestDir !== '') {
            $manifestPath = rtrim($manifestDir, '/') . '/' . $line . '.json';
            if (is_file($manifestPath)) {
                try {
                    $decoded = json_decode((string) file_get_contents($manifestPath), true, 512, JSON_THROW_ON_ERROR);
                    if (is_array($decoded)) {
                        if (is_string($decoded['baseBranch'] ?? null) && trim($decoded['baseBranch']) !== '') {
                            $baseBranch = trim($decoded['baseBranch']);
                        }
                        if (is_string($decoded['integrationBranch'] ?? null) && trim($decoded['integrationBranch']) !== '') {
                            $integrationBranch = trim($decoded['integrationBranch']);
                        }
                    }
                } catch (Throwable) {
                }
            }
        }

        $current = trim($branch);
        if ($current === '') {
            return sprintf('cannot release %s from detached HEAD; checkout "%s"', $version, $baseBranch);
        }
        if ($current === $integrationBranch) {
            return sprintf('cannot release %s from integration branch "%s"; merge into "%s" first', $version, $current, $baseBranch);
        }
        if ($current !== $baseBranch) {
            return sprintf('cannot release %s from branch "%s"; releases must be cut from "%s"', $version, $current, $baseBranch);
        }

        return null;
    }

    public static function trainViolation(string $version, string $manifestDir): ?string
    {
        $line = self::lineFromVersion($version);
        if ($line === null) {
            return sprintf('"%s" is not a valid X.Y.Z version', $version);
        }

        $manifestPath = rtrim($manifestDir, '/') . '/' . $line . '.json';
        if (!is_file($manifestPath)) {
            return null;
        }

        $schemaViolations = self::validateManifestFile($manifestPath, $line);
        if ($schemaViolations !== []) {
            return sprintf('invalid release train manifest %s: %s', $manifestPath, implode('; ', $schemaViolations));
        }

        $data = json_decode((string) file_get_contents($manifestPath), true, 512, JSON_THROW_ON_ERROR);
        $open = [];
        foreach ($data['changes'] as $change) {
            $status = (string) $change['status'];
            if (!in_array($status, self::CLOSED_STATUSES, true)) {
                $open[] = sprintf('%s (%s)', trim((string) $change['id']), $status);
            }
        }

        if ($open !== []) {
            return sprintf(
                'release train %s has %d open change(s) blocking %s: %s',
                $line,
                count($open),
                $version,
                implode(', ', $open),
            );
        }

        return null;
    }

    public static function validateManifestFile(string $manifestPath, ?string $expectedLine = null): array
    {
        if (!is_file($manifestPath)) {
            return [sprintf('manifest %s does not exist', $manifestPath)];
        }

        try {
            $raw = file_get_contents($manifestPath);
            $data = json_decode((string) $raw, true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable $e) {
            return [sprintf('manifest %s is unreadable JSON: %s', $manifestPath, $e->getMessage())];
        }

        return self::validateManifestData($data, $expectedLine);
    }

    public static function validateManifestData(mixed $data, ?string $expectedLine = null): array
    {
        if (!is_array($data) || $data === [] || array_is_list($data)) {
            return ['manifest must decode to a non-empty JSON object'];
        }

        $violations = [];

        $line = $data['line'] ?? null;
        if (!is_string($line) || preg_match('/^\d+\.\d+$/', $line) !== 1) {
            $violations[] = 'manifest "line" must be an X.Y string';
        } elseif ($expectedLine !== null && $line !== $expectedLine) {
            $violations[] = sprintf('manifest line is "%s", expected "%s"', $line, $expectedLine);
        }

        $baseBranch = $data['baseBranch'] ?? null;
        if (!is_string($baseBranch) || trim($baseBranch) === '') {
            $violations[] = 'manifest "baseBranch" must be a non-empty string';
        }

        $integrationBranch = $data['integrationBranch'] ?? null;
        if (!is_string($integrationBranch) || trim($integrationBranch) === '') {
            $violations[] = 'manifest "integrationBranch" must be a non-empty string';
        } elseif (is_string($baseBranch) && trim($integrationBranch) === trim($baseBranch)) {
            $violations[] = 'manifest "integrationBranch" must differ from "baseBranch"';
        }

        $changes = $data['changes'] ?? null;
        if (!is_array($changes) || $changes === [] || !array_is_list($changes)) {
            $violations[] = 'manifest "changes" must be a non-empty JSON array';

            return $violations;
        }

        $seenIds = [];
        foreach ($changes as $index => $change) {
            if (!is_array($change) || $change === [] || array_is_list($change)) {
                $violations[] = sprintf('change at index %d must be a JSON object', $index);
                continue;
            }

            $id = $change['id'] ?? null;
            $label = is_string($id) && trim($id) !== '' ? trim($id) : sprintf('#%d', $index);
            if (!is_string($id) || trim($id) === '') {
                $violations[] = sprintf('change at index %d is missing a non-empty "id"', $index);
            } else {
                $normalizedId = trim($id);
                if (isset($seenIds[$normalizedId])) {
                    $violations[] = sprintf('duplicate change id "%s"', $normalizedId);
                }
                $seenIds[$normalizedId] = true;
            }

            $wave = $change['wave'] ?? null;
            if (!is_int($wave) || $wave < 0) {
                $violations[] = sprintf('change "%s" must have a non-negative integer "wave"', $label);
            }

            $status = $change['status'] ?? null;
            if (!is_string($status) || !in_array($status, self::ALLOWED_STATUSES, true)) {
                $violations[] = sprintf(
                    'change "%s" has invalid status "%s" (allowed: %s)',
                    $label,
                    is_scalar($status) ? (string) $status : 'missing',
                    implode(', ', self::ALLOWED_STATUSES),
                );
            } elseif ($status === 'dropped') {
                $reason = $change['reason'] ?? null;
                if (!is_string($reason) || trim($reason) === '') {
                    $violations[] = sprintf('dropped change "%s" requires a non-empty "reason"', $label);
                }
            }

            if (array_key_exists('reason', $change) && $change['reason'] !== null && !is_string($change['reason'])) {
                $violations[] = sprintf('change "%s" field "reason" must be a string', $label);
            }

            $repos = $change['repos'] ?? null;
            if (!is_array($repos) || $repos === [] || !array_is_list($repos)) {
                $violations[] = sprintf('change "%s" must declare a non-empty "repos" array', $label);
            } else {
                foreach ($repos as $repo) {
                    if (!is_string($repo) || trim($repo) === '') {
                        $violations[] = sprintf('change "%s" contains an empty repository entry in "repos"', $label);
                        break;
                    }
                }
            }
        }

        return $violations;
    }
}
