<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo;

use DateTimeImmutable;
use DateTimeZone;
use Throwable;

final class CandidateGate
{
    public const int DEFAULT_MAX_AGE_SECONDS = 86400;

    public const array ALLOWED_PROFILES = ['pairwise', 'nightly'];

    public static function defaultReceiptPath(string $version): string
    {
        $override = getenv('MAGE_OBSIDIAN_CANDIDATE_RECEIPT');
        if (is_string($override) && $override !== '') {
            return $override;
        }
        $dir = getenv('MAGE_OBSIDIAN_CANDIDATE_RECEIPT_DIR');
        if (!is_string($dir) || $dir === '') {
            $home = getenv('HOME') ?: '';
            $dir = rtrim($home, '/') . '/.local/state/mage-obsidian/candidate-receipts';
        }

        return rtrim($dir, '/') . '/' . $version . '.json';
    }

    public static function computeDigest(array $payload): string
    {
        unset($payload['digest']);
        $canonical = self::canonicalize($payload);
        $encoded = json_encode($canonical, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);

        return hash('sha256', $encoded);
    }

    public static function violations(
        string $receiptPath,
        string $version,
        string $repoKey,
        string $expectedCommit,
        ?int $nowTimestamp = null,
        int $maxAgeSeconds = self::DEFAULT_MAX_AGE_SECONDS,
        array $allowedProfiles = self::ALLOWED_PROFILES,
    ): array {
        if (preg_match('/^\d+\.\d+\.\d+$/', $version) !== 1) {
            return [sprintf('"%s" is not a valid X.Y.Z candidate version', $version)];
        }
        if (!is_file($receiptPath)) {
            return [sprintf(
                'missing candidate receipt at %s; run: zento-matrix-suite --mode candidate --profile pairwise --candidate-version %s',
                $receiptPath,
                $version,
            )];
        }

        try {
            $raw = file_get_contents($receiptPath);
            $data = json_decode((string) $raw, true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable $e) {
            return [sprintf('candidate receipt %s is unreadable JSON: %s', $receiptPath, $e->getMessage())];
        }

        if (!is_array($data)) {
            return [sprintf('candidate receipt %s must decode to a JSON object', $receiptPath)];
        }

        $violations = [];

        if (($data['schema_version'] ?? null) !== 1) {
            $violations[] = sprintf('receipt schema_version is %s, expected 1', (string) ($data['schema_version'] ?? 'missing'));
        }
        if (($data['version'] ?? null) !== $version) {
            $violations[] = sprintf('receipt version is %s, expected %s', (string) ($data['version'] ?? 'missing'), $version);
        }
        if (($data['status'] ?? null) !== 'pass') {
            $violations[] = sprintf('receipt status is %s, expected pass', (string) ($data['status'] ?? 'missing'));
        }

        $profile = (string) ($data['profile'] ?? '');
        if (!in_array($profile, $allowedProfiles, true)) {
            $violations[] = sprintf(
                'receipt profile "%s" is not accepted (expected one of: %s)',
                $profile !== '' ? $profile : 'missing',
                implode(', ', $allowedProfiles),
            );
        }

        $recordedCommit = $data['commits'][$repoKey] ?? null;
        if (!is_string($recordedCommit) || $recordedCommit !== $expectedCommit) {
            $violations[] = sprintf(
                'receipt commit for %s is %s, expected HEAD %s',
                $repoKey,
                is_string($recordedCommit) ? $recordedCommit : 'missing',
                $expectedCommit,
            );
        }

        $cells = $data['cells'] ?? null;
        if (!is_array($cells) || $cells === []) {
            $violations[] = 'receipt contains no executed cells';
        } else {
            foreach ($cells as $cell) {
                if (!is_array($cell) || ($cell['status'] ?? null) !== 'pass') {
                    $cellId = is_array($cell) ? (string) ($cell['id'] ?? 'unknown') : 'unknown';
                    $violations[] = sprintf('candidate cell "%s" did not pass', $cellId);
                }
            }
        }

        $generatedAt = $data['generated_at'] ?? null;
        if (!is_string($generatedAt) || $generatedAt === '') {
            $violations[] = 'receipt is missing generated_at timestamp';
        } else {
            try {
                $ts = (new DateTimeImmutable($generatedAt, new DateTimeZone('UTC')))->getTimestamp();
                $now = $nowTimestamp ?? time();
                if ($now - $ts > $maxAgeSeconds) {
                    $violations[] = sprintf('receipt generated_at %s is older than %d seconds', $generatedAt, $maxAgeSeconds);
                }
                if ($ts - $now > 300) {
                    $violations[] = sprintf('receipt generated_at %s is in the future', $generatedAt);
                }
            } catch (Throwable) {
                $violations[] = sprintf('receipt generated_at "%s" is not a valid timestamp', $generatedAt);
            }
        }

        $digest = $data['digest'] ?? null;
        if (!is_string($digest) || $digest === '') {
            $violations[] = 'receipt is missing digest';
        } else {
            $expectedDigest = self::computeDigest($data);
            if (!hash_equals($expectedDigest, $digest)) {
                $violations[] = 'receipt digest mismatch (tampered or corrupted receipt)';
            }
        }

        return $violations;
    }

    private static function canonicalize(mixed $value): mixed
    {
        if (!is_array($value)) {
            return $value;
        }
        if (!array_is_list($value)) {
            ksort($value);
        }
        foreach ($value as $key => $item) {
            $value[$key] = self::canonicalize($item);
        }

        return $value;
    }
}
