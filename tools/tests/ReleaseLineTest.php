<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\Test;

use MageObsidian\Monorepo\ReleaseLine;
use PHPUnit\Framework\TestCase;

final class ReleaseLineTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        $base = dirname(__DIR__, 2) . '/.claude-tmp';
        if (!is_dir($base)) {
            mkdir($base, 0777, true);
        }
        $this->dir = $base . '/release-line-' . bin2hex(random_bytes(4));
        mkdir($this->dir, 0777, true);
    }

    protected function tearDown(): void
    {
        exec('rm -rf ' . escapeshellarg($this->dir));
    }

    public function testOpenChangesBlock450AndListOpenIdsWithStatuses(): void
    {
        $this->writeManifest('4.5', [
            'line' => '4.5',
            'baseBranch' => 'master',
            'integrationBranch' => 'release/4.5',
            'changes' => [
                ['id' => 'change-merged', 'wave' => 0, 'status' => 'merged', 'repos' => ['framework']],
                ['id' => 'change-dropped', 'wave' => 0, 'status' => 'dropped', 'reason' => 'superseded', 'repos' => ['docs']],
                ['id' => 'change-active', 'wave' => 1, 'status' => 'in_progress', 'repos' => ['framework']],
                ['id' => 'change-next', 'wave' => 2, 'status' => 'planned', 'repos' => ['storefront']],
            ],
        ]);

        $violation = ReleaseLine::trainViolation('4.5.0', $this->dir);

        self::assertNotNull($violation);
        self::assertStringContainsString('change-active (in_progress)', $violation);
        self::assertStringContainsString('change-next (planned)', $violation);
        self::assertStringNotContainsString('change-merged', $violation);
        self::assertStringNotContainsString('change-dropped', $violation);
    }

    public function testAllMergedAndDroppedWithReasonPasses(): void
    {
        $this->writeManifest('4.5', [
            'line' => '4.5',
            'baseBranch' => 'master',
            'integrationBranch' => 'release/4.5',
            'changes' => [
                ['id' => 'change-one', 'wave' => 0, 'status' => 'merged', 'repos' => ['framework', 'docs']],
                ['id' => 'change-two', 'wave' => 1, 'status' => 'dropped', 'reason' => 'deferred to 4.6', 'repos' => ['storefront']],
            ],
        ]);

        self::assertNull(ReleaseLine::trainViolation('4.5.0', $this->dir));
    }

    public function testDuplicateChangeIdsFailValidation(): void
    {
        $this->writeManifest('4.5', [
            'line' => '4.5',
            'baseBranch' => 'master',
            'integrationBranch' => 'release/4.5',
            'changes' => [
                ['id' => 'dup-change', 'wave' => 0, 'status' => 'merged', 'repos' => ['framework']],
                ['id' => 'dup-change', 'wave' => 1, 'status' => 'merged', 'repos' => ['docs']],
            ],
        ]);

        $violation = ReleaseLine::trainViolation('4.5.0', $this->dir);

        self::assertNotNull($violation);
        self::assertStringContainsString('duplicate change id "dup-change"', $violation);
    }

    public function testInvalidStatusFailsValidation(): void
    {
        $this->writeManifest('4.5', [
            'line' => '4.5',
            'baseBranch' => 'master',
            'integrationBranch' => 'release/4.5',
            'changes' => [
                ['id' => 'bad-status', 'wave' => 0, 'status' => 'reviewing', 'repos' => ['framework']],
            ],
        ]);

        $violation = ReleaseLine::trainViolation('4.5.0', $this->dir);

        self::assertNotNull($violation);
        self::assertStringContainsString('invalid status "reviewing"', $violation);
    }

    public function testDroppedWithoutNonEmptyReasonFailsValidation(): void
    {
        $this->writeManifest('4.5', [
            'line' => '4.5',
            'baseBranch' => 'master',
            'integrationBranch' => 'release/4.5',
            'changes' => [
                ['id' => 'dropped-no-reason', 'wave' => 0, 'status' => 'dropped', 'repos' => ['framework']],
                ['id' => 'dropped-blank-reason', 'wave' => 1, 'status' => 'dropped', 'reason' => '   ', 'repos' => ['docs']],
            ],
        ]);

        $violation = ReleaseLine::trainViolation('4.5.0', $this->dir);

        self::assertNotNull($violation);
        self::assertStringContainsString('dropped change "dropped-no-reason" requires a non-empty "reason"', $violation);
        self::assertStringContainsString('dropped change "dropped-blank-reason" requires a non-empty "reason"', $violation);
    }

    public function testInvalidJsonFails(): void
    {
        file_put_contents($this->dir . '/4.5.json', '{"line": "4.5",');

        $violation = ReleaseLine::trainViolation('4.5.0', $this->dir);

        self::assertNotNull($violation);
        self::assertStringContainsString('unreadable JSON', $violation);
    }

    public function test443HotfixPassesThroughWhenNo44ManifestExists(): void
    {
        $this->writeManifest('4.5', [
            'line' => '4.5',
            'baseBranch' => 'master',
            'integrationBranch' => 'release/4.5',
            'changes' => [
                ['id' => 'still-open', 'wave' => 0, 'status' => 'in_progress', 'repos' => ['framework']],
            ],
        ]);

        self::assertNull(ReleaseLine::trainViolation('4.4.3', $this->dir));
    }

    public function testBranchViolationAllowsBaseBranchAndRejectsIntegrationOrFeatureBranch(): void
    {
        $this->writeManifest('4.5', [
            'line' => '4.5',
            'baseBranch' => 'master',
            'integrationBranch' => 'release/4.5',
            'changes' => [
                ['id' => 'done', 'wave' => 0, 'status' => 'merged', 'repos' => ['framework']],
            ],
        ]);

        self::assertNull(ReleaseLine::branchViolation('4.4.3', 'master', $this->dir));
        self::assertNull(ReleaseLine::branchViolation('4.5.0', 'master', $this->dir));

        $integrationViolation = ReleaseLine::branchViolation('4.5.0', 'release/4.5', $this->dir);
        self::assertNotNull($integrationViolation);
        self::assertStringContainsString('integration branch "release/4.5"', $integrationViolation);

        $wrongBranchViolation = ReleaseLine::branchViolation('4.4.3', 'release/4.5', $this->dir);
        self::assertNotNull($wrongBranchViolation);
        self::assertStringContainsString('releases must be cut from "master"', $wrongBranchViolation);

        $detachedViolation = ReleaseLine::branchViolation('4.4.3', '', $this->dir);
        self::assertNotNull($detachedViolation);
        self::assertStringContainsString('detached HEAD', $detachedViolation);
    }

    public function testCommittedRelease45ManifestMatchesSchemaAndBlocks450(): void
    {
        $releaseDir = dirname(__DIR__, 2) . '/release';
        $manifestPath = $releaseDir . '/4.5.json';

        self::assertSame([], ReleaseLine::validateManifestFile($manifestPath, '4.5'));

        $decoded = json_decode((string) file_get_contents($manifestPath), true, 512, JSON_THROW_ON_ERROR);
        self::assertCount(15, $decoded['changes']);
        self::assertNotNull(ReleaseLine::trainViolation('4.5.0', $releaseDir));
        self::assertNull(ReleaseLine::trainViolation('4.4.3', $releaseDir));
    }

    private function writeManifest(string $line, array $payload): void
    {
        file_put_contents(
            $this->dir . '/' . $line . '.json',
            json_encode($payload, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR),
        );
    }
}
