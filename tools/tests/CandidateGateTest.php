<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\Test;

use MageObsidian\Monorepo\CandidateGate;
use PHPUnit\Framework\TestCase;

final class CandidateGateTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        $base = dirname(__DIR__, 2) . '/.claude-tmp';
        if (!is_dir($base)) {
            mkdir($base, 0777, true);
        }
        $this->dir = $base . '/candidate-gate-' . bin2hex(random_bytes(4));
        mkdir($this->dir, 0777, true);
    }

    protected function tearDown(): void
    {
        exec('rm -rf ' . escapeshellarg($this->dir));
    }

    public function testValidPassingReceiptPasses(): void
    {
        $path = $this->writeReceipt([
            'schema_version' => 1,
            'version' => '4.5.0',
            'profile' => 'pairwise',
            'status' => 'pass',
            'generated_at' => '2026-12-13T18:00:00Z',
            'commits' => [
                'framework' => 'aaa111',
                'storefront' => 'bbb222',
                'theme_default' => 'ccc333',
            ],
            'cells' => [
                ['id' => 'golden-mageos-249', 'distro' => 'mageos', 'version' => '2.4.9', 'status' => 'pass'],
            ],
        ]);

        self::assertSame(
            [],
            CandidateGate::violations($path, '4.5.0', 'framework', 'aaa111', strtotime('2026-12-13T19:00:00Z')),
        );
    }

    public function testMissingReceiptFailsWithActionableMessage(): void
    {
        $violations = CandidateGate::violations($this->dir . '/missing.json', '4.5.0', 'framework', 'aaa111');
        self::assertCount(1, $violations);
        self::assertStringContainsString('zento-matrix-suite --mode candidate --profile pairwise --candidate-version 4.5.0', $violations[0]);
    }

    public function testCommitMismatchFails(): void
    {
        $path = $this->writeReceipt([
            'schema_version' => 1,
            'version' => '4.5.0',
            'profile' => 'pairwise',
            'status' => 'pass',
            'generated_at' => '2026-12-13T18:00:00Z',
            'commits' => ['framework' => 'oldsha'],
            'cells' => [['id' => 'c1', 'status' => 'pass']],
        ]);

        $violations = CandidateGate::violations($path, '4.5.0', 'framework', 'newsha', strtotime('2026-12-13T18:30:00Z'));
        self::assertSame(['receipt commit for framework is oldsha, expected HEAD newsha'], $violations);
    }

    public function testTamperedDigestAndStaleTimestampFail(): void
    {
        $path = $this->dir . '/tampered.json';
        $payload = [
            'schema_version' => 1,
            'version' => '4.5.0',
            'profile' => 'pairwise',
            'status' => 'pass',
            'generated_at' => '2026-12-10T00:00:00Z',
            'commits' => ['framework' => 'aaa111'],
            'cells' => [['id' => 'c1', 'status' => 'pass']],
            'digest' => str_repeat('0', 64),
        ];
        file_put_contents($path, json_encode($payload, JSON_THROW_ON_ERROR));

        $violations = CandidateGate::violations($path, '4.5.0', 'framework', 'aaa111', strtotime('2026-12-13T18:00:00Z'));
        self::assertCount(2, $violations);
        self::assertStringContainsString('older than', $violations[0]);
        self::assertStringContainsString('digest mismatch', $violations[1]);
    }

    public function testFailedCellAndDisallowedProfileFail(): void
    {
        $path = $this->writeReceipt([
            'schema_version' => 1,
            'version' => '4.5.0',
            'profile' => 'golden',
            'status' => 'fail',
            'generated_at' => '2026-12-13T18:00:00Z',
            'commits' => ['framework' => 'aaa111'],
            'cells' => [['id' => 'os-247', 'status' => 'fail']],
        ]);

        $violations = CandidateGate::violations($path, '4.5.0', 'framework', 'aaa111', strtotime('2026-12-13T18:10:00Z'));
        self::assertCount(3, $violations);
    }

    private function writeReceipt(array $payload): string
    {
        $payload['digest'] = CandidateGate::computeDigest($payload);
        $path = $this->dir . '/receipt.json';
        file_put_contents($path, json_encode($payload, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));

        return $path;
    }
}
