<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\Test;

use InvalidArgumentException;
use MageObsidian\Monorepo\CandidateGate;
use MageObsidian\Monorepo\ExitGate\CriterionResult;
use MageObsidian\Monorepo\ExitGate\PharArchiveInspector;
use MageObsidian\Monorepo\ExitGate\ProcessCommandRunner;
use MageObsidian\Monorepo\ReleaseExitGate;
use MageObsidian\Monorepo\ReleaseLine;
use Phar;
use PharData;
use PHPUnit\Framework\TestCase;

final class ReleaseExitGateTest extends TestCase
{
    private const array HEADS = [
        'framework' => 'aaa111',
        'storefront' => 'bbb222',
        'theme-default' => 'ccc333',
        'storefront-verification' => 'ddd444',
        'docs' => 'eee555',
    ];

    private const string GENERATED_AT = '2026-12-13T20:00:00Z';

    private string $dir;

    private array $manifest;

    private FakeCommandRunner $runner;

    private FakeArchiveInspector $archives;

    protected function setUp(): void
    {
        $base = dirname(__DIR__, 2) . '/.claude-tmp';
        if (!is_dir($base)) {
            mkdir($base, 0777, true);
        }
        $this->dir = $base . '/exit-gate-' . bin2hex(random_bytes(4));
        mkdir($this->dir, 0777, true);

        $manifest = json_decode((string) file_get_contents(dirname(__DIR__, 2) . '/release/4.5.json'), true, 512, JSON_THROW_ON_ERROR);
        foreach ($manifest['changes'] as $index => $change) {
            $manifest['changes'][$index]['status'] = 'merged';
        }
        $manifest['candidateGate']['receiptPath'] = $this->dir . '/receipts/candidate.json';
        $manifest['demoRehearsal']['receiptPath'] = $this->dir . '/receipts/demo.json';
        $this->manifest = $manifest;

        $this->runner = new FakeCommandRunner();
        $this->archives = new FakeArchiveInspector();

        $this->buildWorld();
    }

    protected function tearDown(): void
    {
        exec('rm -rf ' . escapeshellarg($this->dir));
    }

    public function testShippedManifestIsValidAndKeepsTheRealTrainState(): void
    {
        $manifest = json_decode((string) file_get_contents(dirname(__DIR__, 2) . '/release/4.5.json'), true, 512, JSON_THROW_ON_ERROR);

        self::assertSame([], ReleaseLine::validateManifestData($manifest, '4.5'));
        self::assertSame([], ReleaseExitGate::manifestViolations($manifest));
        self::assertCount(15, $manifest['changes']);
        self::assertSame('4.5.0', $manifest['version']);
        self::assertSame('develop', $manifest['docsBranch']);
        self::assertSame(['framework', 'storefront', 'theme-default', 'storefront-verification', 'docs'], array_keys($manifest['repositories']));
        self::assertSame('develop', $manifest['repositories']['docs']['branch']);
        self::assertSame(
            ['framework:engine', 'framework:packages', 'storefront:packages', 'theme-default:tag', 'docs:publish'],
            array_column($manifest['releaseSequence'], 'id'),
        );
        self::assertSame(range(1, 8), array_column($manifest['exitCriteria'], 'id'));

        $statuses = array_column($manifest['changes'], 'status', 'id');
        self::assertArrayHasKey('docs-convergence-and-cloud-guides', $statuses);
        self::assertArrayHasKey('release-exit-gate-4-5', $statuses);
        foreach ($statuses as $status) {
            self::assertContains($status, ['planned', 'in_progress', 'merged', 'dropped']);
        }
    }

    public function testInvalidManifestIsRejectedBeforeAnyEvaluation(): void
    {
        $manifest = $this->manifest;
        unset($manifest['releaseSequence']);

        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('releaseSequence');
        $this->gate($manifest);
    }

    public function testManifestViolationsReportBrokenCriteriaAndUnknownRepositories(): void
    {
        $manifest = $this->manifest;
        $manifest['exitCriteria'][2]['key'] = 'something-else';
        unset($manifest['exitCriteria'][7]);
        $manifest['exitCriteria'] = array_values($manifest['exitCriteria']);
        $manifest['releaseSequence'][0]['repo'] = 'ghost';
        $manifest['candidateGate']['profile'] = 'weekly';

        $violations = implode("\n", ReleaseExitGate::manifestViolations($manifest));

        self::assertStringContainsString('exit criterion 3 must use key "storefront-verification"', $violations);
        self::assertStringContainsString('exit criterion 8 is not defined', $violations);
        self::assertStringContainsString('unknown repository "ghost"', $violations);
        self::assertStringContainsString('candidateGate.profile', $violations);
    }

    public function testFullyGreenGatePassesCriteriaOneToSevenAndKeepsEightClean(): void
    {
        $report = $this->gate()->evaluate();

        foreach ($report->criteria as $criterion) {
            self::assertSame([], $criterion->violations, sprintf('criterion %d: %s', $criterion->id, implode('; ', $criterion->violations)));
        }
        self::assertTrue($report->passed());
        self::assertCount(8, $report->criteria);
        self::assertStringContainsString('RESULT: PASS', $report->render());
    }

    public function testReportSerializesToStructuredJsonAndReadableTable(): void
    {
        unlink($this->dir . '/receipts/demo.json');

        $report = $this->gate()->evaluate();
        $decoded = json_decode($report->toJson(), true, 512, JSON_THROW_ON_ERROR);

        self::assertFalse($decoded['passed']);
        self::assertSame('4.5.0', $decoded['version']);
        self::assertNull($decoded['step']);
        self::assertCount(8, $decoded['criteria']);
        self::assertSame('fail', $decoded['criteria'][6]['status']);
        self::assertSame('demo-rehearsal', $decoded['criteria'][6]['key']);
        self::assertSame('pass', $decoded['criteria'][0]['status']);
        self::assertSame('framework:engine', $decoded['releaseSequence'][0]['id']);
        self::assertFalse($decoded['releaseSequence'][0]['completed']);

        $table = $report->render();
        self::assertStringContainsString('Demo deploy rehearsal', $table);
        self::assertStringContainsString('FAIL', $table);
        self::assertStringContainsString('bin/release-engine 4.5.0', $table);
        self::assertStringContainsString('RESULT: BLOCKED', $table);
    }

    public function testNonRequiredCriterionDoesNotBlockTheGate(): void
    {
        $manifest = $this->manifest;
        $manifest['exitCriteria'][6]['required'] = false;
        unlink($this->dir . '/receipts/demo.json');

        $report = $this->gate($manifest)->evaluate();

        self::assertFalse($report->criterion(7)?->passed());
        self::assertTrue($report->passed());
        self::assertStringContainsString('WARN', $report->render());
    }

    public function testCriterionOnePassesWhenEveryChangeIsArchivedAndSynced(): void
    {
        $result = $this->gate()->evaluateOpenSpec();

        self::assertSame([], $result->violations);
        self::assertTrue($this->runner->ran('openspec validate --all'));
        self::assertTrue($this->runner->ran('openspec validate cap-release-train-4-5 --type spec --strict'));
    }

    public function testCriterionOneFailsWhileAChangeIsStillOpen(): void
    {
        mkdir($this->dir . '/workspace/openspec/changes/release-exit-gate-4-5', 0777, true);

        $this->assertFails($this->gate()->evaluateOpenSpec(), 'change "release-exit-gate-4-5" is still open');
    }

    public function testCriterionOneFailsWhenAChangeIsNotArchived(): void
    {
        exec('rm -rf ' . escapeshellarg($this->dir . '/workspace/openspec/changes/archive/2026-12-01-storefront-analytics-events'));

        $this->assertFails($this->gate()->evaluateOpenSpec(), 'change "storefront-analytics-events" is not archived');
    }

    public function testCriterionOneFailsWhenTheManifestStillHasPlannedChanges(): void
    {
        $manifest = $this->manifest;
        $manifest['changes'][13]['status'] = 'planned';
        $manifest['changes'][14]['status'] = 'in_progress';

        $this->assertFails($this->gate($manifest)->evaluateOpenSpec(), 'docs-convergence-and-cloud-guides (planned), release-exit-gate-4-5 (in_progress)');
    }

    public function testCriterionOneFailsWhenASpecDeltaWasNotSynced(): void
    {
        exec('rm -rf ' . escapeshellarg($this->dir . '/workspace/openspec/specs/cap-storefront-analytics-events'));

        $this->assertFails($this->gate()->evaluateOpenSpec(), 'spec "cap-storefront-analytics-events" of archived change "storefront-analytics-events" is not synced');
    }

    public function testCriterionOneSupportsNestedDomainCapabilityPaths(): void
    {
        $nestedArchive = $this->dir . '/workspace/openspec/changes/archive/2026-12-01-release-train-4-5/specs/release-train/guard';
        mkdir($nestedArchive, 0777, true);
        file_put_contents($nestedArchive . '/spec.md', "# spec\n");

        $this->assertFails($this->gate()->evaluateOpenSpec(), 'spec "release-train/guard" of archived change "release-train-4-5" is not synced');

        $nestedMain = $this->dir . '/workspace/openspec/specs/release-train/guard';
        mkdir($nestedMain, 0777, true);
        file_put_contents($nestedMain . '/spec.md', "# spec\n");

        $manifest = $this->manifest;
        $manifest['openspec']['strictSyncedSpecs'] = true;
        $result = $this->gate($manifest)->evaluateOpenSpec();

        self::assertSame([], $result->violations);
        self::assertTrue($this->runner->ran('openspec validate release-train/guard --type spec --strict'));
    }

    public function testCriterionOneFailsWhenStrictValidationFails(): void
    {
        $this->runner->on('openspec validate', 1, "Totals: 1 failed\n");

        $this->assertFails($this->gate()->evaluateOpenSpec(), 'openspec validate --all failed (exit 1)');
    }

    public function testCriterionOneFailsWhenTheChangeCountDrifts(): void
    {
        $manifest = $this->manifest;
        $manifest['openspec']['expectedChanges'] = 16;

        $this->assertFails($this->gate($manifest)->evaluateOpenSpec(), 'expected exactly 16');
    }

    public function testCriterionOneIgnoresDroppedChangesThatWereNeverArchived(): void
    {
        $manifest = $this->manifest;
        $manifest['changes'][0]['status'] = 'dropped';
        $manifest['changes'][0]['reason'] = 'superseded';
        exec('rm -rf ' . escapeshellarg($this->dir . '/workspace/openspec/changes/archive/2026-12-01-release-train-4-5'));

        self::assertSame([], $this->gate($manifest)->evaluateOpenSpec()->violations);
    }

    public function testCriterionTwoPassesWithAFreshReceiptBoundToHeadAndAGreenGoldenCell(): void
    {
        $this->runner->on('gh api', 0, "success\n");

        $result = $this->gate()->evaluateCandidateGate();

        self::assertSame([], $result->violations);
        self::assertTrue($this->runner->ran('commits/aaa111/check-runs'));
    }

    public function testCriterionTwoFailsWhenTheReceiptIsMissing(): void
    {
        unlink($this->dir . '/receipts/candidate.json');

        $result = $this->gate()->evaluateCandidateGate();

        $this->assertFails($result, 'missing candidate receipt');
        $this->assertFails($result, 'zento-matrix-suite --mode candidate --profile pairwise --candidate-version 4.5.0');
    }

    public function testCriterionTwoFailsWhenTheReceiptShaIsStale(): void
    {
        $this->candidateReceipt(['commits' => ['framework' => '0ld0000', 'storefront' => 'bbb222', 'theme_default' => 'ccc333']]);

        $this->assertFails($this->gate()->evaluateCandidateGate(), 'receipt commit for framework is 0ld0000, expected HEAD aaa111');
    }

    public function testCriterionTwoFailsWhenTheStorefrontOrThemeCommitMoved(): void
    {
        $this->candidateReceipt(['commits' => ['framework' => 'aaa111', 'storefront' => 'bbb000', 'theme_default' => 'ccc000']]);

        $result = $this->gate()->evaluateCandidateGate();

        $this->assertFails($result, 'receipt commit for storefront is bbb000');
        $this->assertFails($result, 'receipt commit for theme_default is ccc000');
    }

    public function testCriterionTwoFailsWhenTheReceiptIsOlderThanTheAllowedAge(): void
    {
        $this->candidateReceipt(['generated_at' => '2026-12-10T00:00:00Z']);

        $this->assertFails($this->gate()->evaluateCandidateGate(), 'older than 86400 seconds');
    }

    public function testCriterionTwoFailsWhenTheReceiptWasTamperedWith(): void
    {
        $path = $this->dir . '/receipts/candidate.json';
        $data = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        $data['status'] = 'pass';
        $data['cells'][0]['id'] = 'edited-after-signing';
        file_put_contents($path, json_encode($data, JSON_THROW_ON_ERROR));

        $this->assertFails($this->gate()->evaluateCandidateGate(), 'digest mismatch');
    }

    public function testCriterionTwoFailsWhenTheProfileIsNotPairwise(): void
    {
        $this->candidateReceipt(['profile' => 'nightly']);

        $this->assertFails($this->gate()->evaluateCandidateGate(), 'receipt profile "nightly" is not accepted');
    }

    public function testCriterionTwoFailsWhenTheGoldenCellIsNotGreen(): void
    {
        $this->runner->on('gh api', 0, "failure\n");

        $this->assertFails($this->gate()->evaluateCandidateGate(), '"Golden Cell" check is not green for commit aaa111');
    }

    public function testCriterionTwoFailsWhenGitHubCannotBeQueried(): void
    {
        $this->runner->on('gh api', 4, "gh: not logged in\n");

        $this->assertFails($this->gate()->evaluateCandidateGate(), 'could not query GitHub Actions');
    }

    public function testCriterionTwoSkipsTheGoldenQueryWhenTheReceiptAlreadyFails(): void
    {
        $this->candidateReceipt(['status' => 'fail']);

        $this->gate()->evaluateCandidateGate();

        self::assertFalse($this->runner->ran('gh api'));
    }

    public function testCriterionTwoBindsTheReceiptToTheCommitBeforeTheReleaseCommit(): void
    {
        $this->runner->on('-C ' . $this->repo('framework') . ' rev-parse -q --verify refs/tags/4.5.0^{commit}', 0, 'aaa111');
        $this->runner->on('-C ' . $this->repo('framework') . ' rev-parse -q --verify aaa111^', 0, 'abc999');
        $this->candidateReceipt(['commits' => ['framework' => 'abc999', 'storefront' => 'bbb222', 'theme_default' => 'ccc333']]);

        self::assertSame([], $this->gate()->evaluateCandidateGate()->violations);
    }

    public function testCriterionThreePassesWithGreenReceiptsForDevEeAndMageos(): void
    {
        self::assertSame([], $this->gate()->evaluateStorefrontVerification()->violations);
    }

    public function testCriterionThreeFailsOnAnyCspViolation(): void
    {
        $this->verificationReceipt('mageos', ['cspViolations' => 2]);

        $result = $this->gate()->evaluateStorefrontVerification();

        $this->assertFails($result, 'storefront-verification "mageos" reports 2 CSP violation(s), allowed 0');
    }

    public function testCriterionThreeFailsOnAnE2eRegression(): void
    {
        $this->verificationReceipt('ee', ['e2eRegressions' => 3]);

        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'storefront-verification "ee" reports 3 E2E regression(s)');
    }

    public function testCriterionThreeFailsOnAPerformanceBudgetRegression(): void
    {
        $this->verificationReceipt('dev', ['perfRegressions' => 1]);

        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'storefront-verification "dev" reports 1 performance budget regression(s)');
    }

    public function testCriterionThreeFailsWhenAnEnvironmentReceiptIsMissing(): void
    {
        unlink($this->repo('storefront-verification') . '/release-receipts/4.5.0/ee.json');

        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'receipt for "ee" is missing');
    }

    public function testCriterionThreeFailsWhenTheReceiptIsBoundToAnotherCommit(): void
    {
        $this->verificationReceipt('dev', ['commit' => 'f00f00']);

        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'receipt commit is f00f00, expected HEAD ddd444');
    }

    public function testCriterionThreeAcceptsAFullRunWhereOnlySmokeIsRequiredButNotTheReverse(): void
    {
        $this->verificationReceipt('ee', ['mode' => 'full']);
        self::assertSame([], $this->gate()->evaluateStorefrontVerification()->violations);

        $this->verificationReceipt('dev', ['mode' => 'smoke']);
        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'storefront-verification "dev" receipt mode is smoke, expected full');
    }

    public function testCriterionThreeFailsWhenKnownGapsChangedAfterTheRun(): void
    {
        $this->put($this->repo('storefront-verification') . '/registry/known-gaps.json', json_encode(['entries' => [['id' => 'new/gap', 'status' => 'resolved']]], JSON_THROW_ON_ERROR));

        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'different known-gaps.json');
    }

    public function testCriterionThreeFailsWhenAKnownGapIsStillOpen(): void
    {
        $this->put($this->repo('storefront-verification') . '/registry/known-gaps.json', json_encode(['entries' => [['id' => 'parity/open-gap', 'status' => 'open']]], JSON_THROW_ON_ERROR));
        foreach (['dev', 'ee', 'mageos'] as $environment) {
            $this->verificationReceipt($environment);
        }

        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'known gap "parity/open-gap" is still open');
    }

    public function testCriterionThreeFailsWhenThePerformanceBudgetsAreMissing(): void
    {
        unlink($this->repo('storefront-verification') . '/perf/budgets.json');

        $this->assertFails($this->gate()->evaluateStorefrontVerification(), 'performance budgets file');
    }

    public function testCriterionFourPassesWhenEveryCellRanTheWiringGroupGreen(): void
    {
        self::assertSame([], $this->gate()->evaluateWiring()->violations);
    }

    public function testCriterionFourFailsWhenACellHasNoWiringResult(): void
    {
        $this->candidateReceipt(['cells' => [
            ['id' => 'golden-mageos-249', 'status' => 'pass', 'wiring' => ['status' => 'pass', 'tests' => 9, 'failures' => 0]],
            ['id' => 'ee-249', 'status' => 'pass'],
        ]]);

        $this->assertFails($this->gate()->evaluateWiring(), 'matrix cell "ee-249" has no @group wiring result');
    }

    public function testCriterionFourFailsWhenTheWiringSuiteFailedOrRanNothing(): void
    {
        $this->candidateReceipt(['cells' => [
            ['id' => 'cell-red', 'status' => 'pass', 'wiring' => ['status' => 'fail', 'tests' => 9, 'failures' => 2]],
            ['id' => 'cell-empty', 'status' => 'pass', 'wiring' => ['status' => 'pass', 'tests' => 0, 'failures' => 0]],
        ]]);

        $result = $this->gate()->evaluateWiring();

        $this->assertFails($result, 'matrix cell "cell-red" @group wiring status is fail');
        $this->assertFails($result, 'matrix cell "cell-red" @group wiring has 2 failure(s)');
        $this->assertFails($result, 'matrix cell "cell-empty" @group wiring ran no tests');
    }

    public function testCriterionFourFailsWithoutAReceipt(): void
    {
        unlink($this->dir . '/receipts/candidate.json');

        $this->assertFails($this->gate()->evaluateWiring(), 'candidate receipt is missing');
    }

    public function testCriterionFourFailsWhenThereAreNoCells(): void
    {
        $this->candidateReceipt(['cells' => []]);

        $this->assertFails($this->gate()->evaluateWiring(), 'contains no matrix cells');
    }

    public function testCriterionFourToleratesCellsWithoutWiringWhenNotRequiredEverywhere(): void
    {
        $manifest = $this->manifest;
        $manifest['wiring']['requireEveryMatrixCell'] = false;
        $this->candidateReceipt(['cells' => [['id' => 'cell-a', 'status' => 'pass']]]);

        self::assertSame([], $this->gate($manifest)->evaluateWiring()->violations);
    }

    public function testCriterionFivePassesWhenArchivesCarryLicenseAndNoticeAndAuditsAreClean(): void
    {
        $result = $this->gate()->evaluateSupplyChain();

        self::assertSame([], $result->violations);
        self::assertTrue($this->runner->ran('monorepo-builder validate'));
        self::assertTrue($this->runner->ran('composer archive --format=zip'));
        self::assertTrue($this->runner->ran('audit-exceptions-check.mjs --composer'));
    }

    public function testCriterionFiveFailsWhenAnArchiveIsMissingNotice(): void
    {
        $manifest = $this->manifest;
        $manifest['supplyChain']['archive']['packageRequiredFiles'] = ['storefront/shop' => ['NOTICE']];
        $this->archives->withEntries('storefront-shop.zip', ['LICENSE', 'composer.json']);

        $result = $this->gate($manifest)->evaluateSupplyChain();

        $this->assertFails($result, 'archive of storefront/shop is missing NOTICE');
        self::assertCount(1, $result->violations);
    }

    public function testCriterionFiveFailsWhenAnArchiveIsMissingLicense(): void
    {
        $this->archives->withEntries('framework-core.zip', ['NOTICE', 'composer.json']);

        $this->assertFails($this->gate()->evaluateSupplyChain(), 'archive of framework/core is missing LICENSE');
    }

    public function testCriterionFiveFailsWhenAnArchiveCannotBeBuiltOrRead(): void
    {
        $this->archives->withEntries('framework-core.zip', []);
        $this->runner->on('--file storefront-shop', 1, "Could not archive\n");

        $result = $this->gate()->evaluateSupplyChain();

        $this->assertFails($result, 'archive of framework/core is empty or unreadable');
        $this->assertFails($result, 'composer archive failed for storefront/shop');
    }

    public function testCriterionFiveHonorsExemptPackages(): void
    {
        $manifest = $this->manifest;
        $manifest['supplyChain']['archive']['exemptPackages'] = ['storefront/shop'];
        $this->archives->withEntries('storefront-shop.zip', ['composer.json']);

        self::assertSame([], $this->gate($manifest)->evaluateSupplyChain()->violations);
    }

    public function testCriterionFiveFailsOnAnExpiredAuditWaiver(): void
    {
        $this->waivers([
            'composer' => [['advisory' => 'PKSA-1', 'package' => 'vendor/lib', 'reason' => 'no fix', 'expiresAt' => '2026-12-14']],
            'pnpm' => [['advisory' => 'GHSA-2', 'package' => 'left-pad', 'reason' => 'dev only', 'expiresAt' => '2026-11-01']],
        ]);

        $result = $this->gate()->evaluateSupplyChain();

        $this->assertFails($result, 'composer waiver PKSA-1 (vendor/lib) expired on 2026-12-14');
        $this->assertFails($result, 'pnpm waiver GHSA-2 (left-pad) expired on 2026-11-01');
    }

    public function testCriterionFiveFailsOnAMalformedWaiverDate(): void
    {
        $this->waivers(['composer' => [['advisory' => 'PKSA-1', 'package' => 'vendor/lib', 'reason' => 'x', 'expiresAt' => '14/12/2026']], 'pnpm' => []]);

        $this->assertFails($this->gate()->evaluateSupplyChain(), 'invalid expiresAt');
    }

    public function testCriterionFiveAcceptsAWaiverThatHasNotExpired(): void
    {
        $this->waivers(['composer' => [['advisory' => 'PKSA-1', 'package' => 'vendor/lib', 'reason' => 'no fix', 'expiresAt' => '2027-01-15']], 'pnpm' => []]);

        self::assertSame([], $this->gate()->evaluateSupplyChain()->violations);
    }

    public function testCriterionFiveFailsWhenTheBlockingAuditFails(): void
    {
        $this->runner->on('audit-exceptions-check.mjs', 1, "Unhandled vulnerability [composer] vendor/lib: PKSA-9 (high)\n");

        $this->assertFails($this->gate()->evaluateSupplyChain(), 'Unhandled vulnerability [composer] vendor/lib: PKSA-9');
    }

    public function testCriterionFiveFailsWhenMonorepoBuilderValidationFails(): void
    {
        $this->runner->on('monorepo-builder validate', 1, "version mismatch\n");

        $this->assertFails($this->gate()->evaluateSupplyChain(), 'monorepo-builder validate failed in');
    }

    public function testCriterionFiveFailsWhenNpmProvenanceCannotBeSatisfied(): void
    {
        $this->put($this->repo('framework') . '/packages/js-package-utils/package.json', json_encode(['name' => 'mage-obsidian', 'version' => '4.4.2'], JSON_THROW_ON_ERROR));
        $this->put($this->repo('framework') . '/.github/workflows/release.yml', "permissions:\n  contents: read\n");

        $result = $this->gate()->evaluateSupplyChain();

        $this->assertFails($result, 'has no repository url');
        $this->assertFails($result, 'does not contain "id-token: write"');
    }

    public function testCriterionFiveRunsTheConfiguredNpmDryRun(): void
    {
        $manifest = $this->manifest;
        $manifest['supplyChain']['npmProvenance']['dryRun'] = ['npm', 'publish', '--dry-run', '--provenance'];
        $this->runner->on('npm publish --dry-run --provenance', 1, "provenance unsupported\n");

        $this->assertFails($this->gate($manifest)->evaluateSupplyChain(), 'npm publish --dry-run --provenance failed');
    }

    public function testCriterionSixPassesWhenAllDocsChecksAndTheStrictBuildPass(): void
    {
        $result = $this->gate()->evaluateDocs();

        self::assertSame([], $result->violations);
        foreach (['parity', 'voseo', 'links', 'links_internal', 'phrases', 'redirects'] as $check) {
            self::assertTrue($this->runner->ran('python3 -m docs_checks ' . $check), $check);
        }
        self::assertTrue($this->runner->ran('mkdocs build --strict'));
    }

    public function testCriterionSixFailsWhenADocsCheckFails(): void
    {
        $this->runner->on('docs_checks voseo', 1, "docs/es/page.md:4: voseo found\n");

        $result = $this->gate()->evaluateDocs();

        $this->assertFails($result, 'docs_checks voseo failed (exit 1): docs/es/page.md:4: voseo found');
        self::assertCount(1, $result->violations);
    }

    public function testCriterionSixFailsWhenTheStrictMkdocsBuildFails(): void
    {
        $this->runner->on('mkdocs build', 1, "WARNING - broken anchor\n");

        $this->assertFails($this->gate()->evaluateDocs(), 'mkdocs build --strict failed (exit 1)');
    }

    public function testCriterionSevenPassesWithARehearsalReceiptForHead(): void
    {
        self::assertSame([], $this->gate()->evaluateDemoRehearsal()->violations);
    }

    public function testCriterionSevenFailsWithoutARehearsalReceipt(): void
    {
        unlink($this->dir . '/receipts/demo.json');

        $result = $this->gate()->evaluateDemoRehearsal();

        $this->assertFails($result, 'demo rehearsal receipt is missing');
        $this->assertFails($result, 'non-publishing rehearsal of deploy-demo.sh');
    }

    public function testCriterionSevenFailsWhenTheReceiptBelongsToAnotherHead(): void
    {
        $this->demoReceipt(['commits' => ['framework' => 'aaa000', 'storefront' => 'bbb222', 'theme_default' => 'ccc333']]);

        $this->assertFails($this->gate()->evaluateDemoRehearsal(), 'demo rehearsal commit for framework is aaa000, expected HEAD aaa111');
    }

    public function testCriterionSevenFailsWhenTheRehearsalPublishedSomething(): void
    {
        $this->demoReceipt(['published' => true]);

        $this->assertFails($this->gate()->evaluateDemoRehearsal(), 'published=false');
    }

    public function testCriterionSevenFailsOnFailedStaleOrUnknownModeRehearsals(): void
    {
        $this->demoReceipt(['status' => 'fail', 'mode' => 'live', 'generated_at' => '2026-12-01T00:00:00Z']);

        $result = $this->gate()->evaluateDemoRehearsal();

        $this->assertFails($result, 'demo rehearsal status is fail');
        $this->assertFails($result, 'demo rehearsal mode "live" is not accepted');
        $this->assertFails($result, 'older than 86400 seconds');
    }

    public function testCriterionSevenFailsWhenTheReceiptWasTamperedWith(): void
    {
        $path = $this->dir . '/receipts/demo.json';
        $data = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        $data['published'] = false;
        $data['mode'] = 'rehearsal-slot';
        file_put_contents($path, json_encode($data, JSON_THROW_ON_ERROR));

        $this->assertFails($this->gate()->evaluateDemoRehearsal(), 'digest mismatch');
    }

    public function testCriterionEightPassesWithACleanTagStateAndPrintsThePlan(): void
    {
        $result = $this->gate()->evaluateReleaseSequence();

        self::assertSame([], $result->violations);
        self::assertSame('1. framework:engine: bin/release-engine 4.5.0', $result->notes[0]);
        self::assertSame('5. docs:publish: publish develop to master with the final 4.5.0 changelog', $result->notes[4]);
    }

    public function testCriterionEightFailsWhenATagExistsOutOfOrder(): void
    {
        $this->cut('storefront', '4.5.0');

        $this->assertFails($this->gate()->evaluateReleaseSequence(), 'out-of-order tags: "storefront:packages" is already cut but its predecessor "framework:engine" is not');
    }

    public function testCriterionEightFailsWhenFrameworkPackagesAreTaggedWithoutTheEngine(): void
    {
        $this->cut('framework', '4.5.0');

        $this->assertFails($this->gate()->evaluateReleaseSequence(), '"framework:packages" is already cut but its predecessor "framework:engine" is not');
    }

    public function testCriterionEightAcceptsAPartiallyCutPrefix(): void
    {
        $this->cut('framework', 'engine-4.5.0');
        $this->cut('framework', '4.5.0');

        $report = $this->gate()->evaluate();

        self::assertSame([], $report->criterion(8)?->violations);
        self::assertTrue($report->sequence[0]['completed']);
        self::assertTrue($report->sequence[1]['completed']);
        self::assertFalse($report->sequence[2]['completed']);
    }

    public function testCriterionEightDetectsRemoteOnlyTags(): void
    {
        $this->runner->on('-C ' . $this->repo('framework') . ' ls-remote --exit-code --tags origin refs/tags/engine-4.5.0', 0, "abc\trefs/tags/engine-4.5.0\n");

        $report = $this->gate()->evaluate();

        self::assertTrue($report->sequence[0]['completed']);
    }

    public function testStepBlocksCuttingOutOfOrder(): void
    {
        $result = $this->gate()->evaluateReleaseSequence('storefront:packages');

        $this->assertFails($result, 'step "storefront:packages" cannot run before "framework:engine" is completed');
        $this->assertFails($result, 'step "storefront:packages" cannot run before "framework:packages" is completed');
    }

    public function testStepRejectsAnUnknownIdentifier(): void
    {
        $this->assertFails($this->gate()->evaluateReleaseSequence('framework:everything'), 'unknown release step "framework:everything"');
    }

    public function testStepRejectsAStepThatIsAlreadyCut(): void
    {
        $this->cut('framework', 'engine-4.5.0');

        $this->assertFails($this->gate()->evaluateReleaseSequence('framework:engine'), 'step "framework:engine" is already completed');
    }

    public function testStepFrameworkPackagesWaitsForTheNpmPublication(): void
    {
        $this->cut('framework', 'engine-4.5.0');

        $this->assertFails($this->gate()->evaluateReleaseSequence('framework:packages'), 'requires mage-obsidian@4.5.0 to be published on npm first');

        $this->runner->on('npm view mage-obsidian@4.5.0 version', 0, "4.5.0\n");
        self::assertSame([], $this->gate()->evaluateReleaseSequence('framework:packages')->violations);
    }

    public function testStepDocsPublishWaitsForTheFinalChangelog(): void
    {
        $this->cutEverythingBeforeDocs();

        $this->assertFails($this->gate()->evaluateReleaseSequence('docs:publish'), 'changelog.md to not contain "In development"');
        $this->put($this->repo('docs') . '/docs/project/changelog.md', "# Changelog\n\n## 4.5.0 — Released\n");
        $this->assertFails($this->gate()->evaluateReleaseSequence('docs:publish'), 'changelog.es.md to not contain "En desarrollo"');

        $this->finalChangelog();
        self::assertSame([], $this->gate()->evaluateReleaseSequence('docs:publish')->violations);
    }

    public function testStepDocsPublishFailsWithoutAChangelogEntry(): void
    {
        $this->cutEverythingBeforeDocs();
        $this->put($this->repo('docs') . '/docs/project/changelog.md', "# Changelog\n");
        $this->put($this->repo('docs') . '/docs/project/changelog.es.md', "# Registro de cambios\n");

        $this->assertFails($this->gate()->evaluateReleaseSequence('docs:publish'), 'changelog.md to contain "## 4.5.0"');
    }

    public function testStepMustPassCriteriaOneToSevenToAuthorizeTheCut(): void
    {
        unlink($this->dir . '/receipts/demo.json');

        $report = $this->gate()->evaluate('framework:engine');

        self::assertFalse($report->passed());
        self::assertSame([], $report->criterion(8)?->violations);
        self::assertFalse($report->criterion(7)?->passed());
    }

    public function testStepsProgressInOrderUntilTheWholeSequenceIsCut(): void
    {
        $this->finalChangelog();
        $this->runner->on('npm view mage-obsidian@4.5.0 version', 0, "4.5.0\n");

        $sequence = [
            ['framework:engine', 'framework', 'engine-4.5.0'],
            ['framework:packages', 'framework', '4.5.0'],
            ['storefront:packages', 'storefront', '4.5.0'],
            ['theme-default:tag', 'theme-default', '4.5.0'],
            ['docs:publish', 'docs', null],
        ];

        foreach ($sequence as $position => [$step, $repo, $tag]) {
            $report = $this->gate()->evaluate($step);
            self::assertTrue($report->passed(), sprintf('%s: %s', $step, implode('; ', $report->criterion(8)?->violations ?? [])));
            self::assertSame($step, $report->step);

            foreach ($sequence as $laterPosition => [$later]) {
                if ($laterPosition > $position) {
                    $blocked = $this->gate()->evaluateReleaseSequence($later);
                    self::assertFalse($blocked->passed(), $later . ' must stay blocked until ' . $step . ' is cut');
                }
            }

            if ($tag === null) {
                $this->runner->on('-C ' . $this->repo($repo) . ' merge-base --is-ancestor develop master', 0);
            } else {
                $this->cut($repo, $tag);
            }

            $after = $this->gate()->evaluate();
            self::assertSame([], $after->criterion(8)?->violations);
            self::assertSame($position + 1, count(array_filter(array_column($after->sequence, 'completed'))));
        }

        $final = $this->gate()->evaluate();
        self::assertTrue($final->passed());
        self::assertSame([true, true, true, true, true], array_column($final->sequence, 'completed'));
    }

    public function testPharArchiveInspectorListsEntriesAndToleratesMissingFiles(): void
    {
        $path = $this->dir . '/pkg.zip';
        $archive = new PharData($path, 0, null, Phar::ZIP);
        $archive->addFromString('LICENSE', 'MIT');
        $archive->addFromString('src/Foo.php', '<?php');

        $inspector = new PharArchiveInspector();

        self::assertSame(['LICENSE', 'src/Foo.php'], $inspector->entries($path));
        self::assertSame([], $inspector->entries($this->dir . '/missing.zip'));
    }

    public function testProcessCommandRunnerReportsExitCodeOutputAndEnvironment(): void
    {
        $runner = new ProcessCommandRunner();

        $result = $runner->run(['php', '-r', 'echo getenv("EXIT_GATE_PROBE"); fwrite(STDERR, "!"); exit(3);'], $this->dir, ['EXIT_GATE_PROBE' => 'on']);

        self::assertSame(3, $result->exitCode);
        self::assertSame('on!', $result->output);
        self::assertFalse($result->succeeded());
        self::assertSame(127, $runner->run(['php', '-v'], $this->dir . '/missing')->exitCode);
        self::assertSame(127, $runner->run([], $this->dir)->exitCode);
    }

    private function gate(?array $manifest = null): ReleaseExitGate
    {
        $paths = ['openspec' => $this->dir . '/workspace'];
        foreach (array_keys(self::HEADS) as $key) {
            $paths[$key] = $this->repo($key);
        }

        return new ReleaseExitGate(
            $manifest ?? $this->manifest,
            'release/4.5.json',
            $this->dir,
            $this->runner,
            new FixedClock(),
            $this->archives,
            $this->dir . '/work',
            $paths,
        );
    }

    private function repo(string $key): string
    {
        return $this->dir . '/repos/' . $key;
    }

    private function assertFails(CriterionResult $result, string $fragment): void
    {
        self::assertFalse($result->passed(), 'expected the criterion to fail');
        self::assertStringContainsString($fragment, implode("\n", $result->violations));
    }

    private function put(string $path, string $content): void
    {
        if (!is_dir(dirname($path))) {
            mkdir(dirname($path), 0777, true);
        }
        file_put_contents($path, $content);
    }

    private function sign(array $payload): array
    {
        $payload['digest'] = CandidateGate::computeDigest($payload);

        return $payload;
    }

    private function writeSigned(string $path, array $payload): void
    {
        $this->put($path, json_encode($this->sign($payload), JSON_THROW_ON_ERROR));
    }

    private function candidateReceipt(array $overrides = []): void
    {
        $this->writeSigned($this->dir . '/receipts/candidate.json', array_replace([
            'schema_version' => 1,
            'version' => '4.5.0',
            'profile' => 'pairwise',
            'status' => 'pass',
            'generated_at' => self::GENERATED_AT,
            'commits' => ['framework' => 'aaa111', 'storefront' => 'bbb222', 'theme_default' => 'ccc333'],
            'cells' => [
                ['id' => 'golden-mageos-249', 'status' => 'pass', 'wiring' => ['status' => 'pass', 'tests' => 9, 'failures' => 0]],
                ['id' => 'ee-249', 'status' => 'pass', 'wiring' => ['status' => 'pass', 'tests' => 9, 'failures' => 0]],
            ],
        ], $overrides));
    }

    private function demoReceipt(array $overrides = []): void
    {
        $this->writeSigned($this->dir . '/receipts/demo.json', array_replace([
            'schema_version' => 1,
            'version' => '4.5.0',
            'mode' => 'dry-run',
            'status' => 'pass',
            'published' => false,
            'generated_at' => self::GENERATED_AT,
            'commits' => ['framework' => 'aaa111', 'storefront' => 'bbb222', 'theme_default' => 'ccc333'],
        ], $overrides));
    }

    private function verificationReceipt(string $environment, array $overrides = []): void
    {
        $modes = ['dev' => 'full', 'ee' => 'smoke', 'mageos' => 'full'];
        $gaps = $this->repo('storefront-verification') . '/registry/known-gaps.json';
        $this->writeSigned($this->repo('storefront-verification') . '/release-receipts/4.5.0/' . $environment . '.json', array_replace([
            'schema_version' => 1,
            'environment' => $environment,
            'version' => '4.5.0',
            'mode' => $modes[$environment],
            'status' => 'pass',
            'commit' => 'ddd444',
            'cspViolations' => 0,
            'e2eRegressions' => 0,
            'perfRegressions' => 0,
            'knownGapsSha256' => hash_file('sha256', $gaps),
        ], $overrides));
    }

    private function waivers(array $waivers): void
    {
        $this->put($this->repo('framework') . '/.github/audit-exceptions.json', json_encode($waivers, JSON_THROW_ON_ERROR));
    }

    private function finalChangelog(): void
    {
        $this->put($this->repo('docs') . '/docs/project/changelog.md', "# Changelog\n\n## 4.5.0 — Released\n");
        $this->put($this->repo('docs') . '/docs/project/changelog.es.md', "# Registro de cambios\n\n## 4.5.0 — Publicada\n");
    }

    private function cut(string $repo, string $tag): void
    {
        $this->runner->on('-C ' . $this->repo($repo) . ' rev-parse -q --verify refs/tags/' . $tag, 0, 'f00dfeed');
    }

    private function cutEverythingBeforeDocs(): void
    {
        foreach ([['framework', 'engine-4.5.0'], ['framework', '4.5.0'], ['storefront', '4.5.0'], ['theme-default', '4.5.0']] as [$repo, $tag]) {
            $this->cut($repo, $tag);
        }
        $this->runner->on('npm view mage-obsidian@4.5.0 version', 0, "4.5.0\n");
    }

    private function buildWorld(): void
    {
        $this->runner->on('rev-parse -q --verify refs/tags', 1);
        $this->runner->on('ls-remote', 2);
        $this->runner->on('merge-base', 1);
        foreach (self::HEADS as $key => $sha) {
            $this->runner->on('-C ' . $this->repo($key) . ' rev-parse -q --verify HEAD', 0, $sha . "\n");
        }

        foreach ($this->manifest['changes'] as $change) {
            $id = $change['id'];
            $this->put($this->dir . '/workspace/openspec/changes/archive/2026-12-01-' . $id . '/specs/cap-' . $id . '/spec.md', "## ADDED Requirements\n");
            $this->put($this->dir . '/workspace/openspec/specs/cap-' . $id . '/spec.md', "## Requirements\n");
        }

        $this->put($this->repo('framework') . '/packages/core/composer.json', '{"name":"mage-obsidian/core"}');
        $this->put($this->repo('storefront') . '/packages/shop/composer.json', '{"name":"mage-obsidian/shop"}');
        $this->put($this->repo('framework') . '/packages/js-package-utils/package.json', json_encode([
            'name' => 'mage-obsidian',
            'version' => '4.4.2',
            'repository' => ['type' => 'git', 'url' => 'git+https://github.com/mage-obsidian/framework.git'],
        ], JSON_THROW_ON_ERROR));
        $this->put($this->repo('framework') . '/.github/workflows/release.yml', "permissions:\n  id-token: write\n");
        $this->waivers(['composer' => [], 'pnpm' => []]);

        $this->put($this->repo('storefront-verification') . '/perf/budgets.json', '{"schemaVersion":1}');
        $this->put($this->repo('storefront-verification') . '/registry/known-gaps.json', json_encode(['entries' => [['id' => 'parity/a', 'status' => 'resolved']]], JSON_THROW_ON_ERROR));
        foreach (['dev', 'ee', 'mageos'] as $environment) {
            $this->verificationReceipt($environment);
        }

        $this->put($this->repo('docs') . '/docs/project/changelog.md', "# Changelog\n\n## 4.5.0 — In development\n");
        $this->put($this->repo('docs') . '/docs/project/changelog.es.md', "# Registro de cambios\n\n## 4.5.0 — En desarrollo\n");

        $this->runner->on('gh api', 0, "success\n");
        $this->candidateReceipt();
        $this->demoReceipt();
    }
}
