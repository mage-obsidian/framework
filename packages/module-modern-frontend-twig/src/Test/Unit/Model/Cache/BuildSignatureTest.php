<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Cache;

use MageObsidian\ModernFrontendTwig\Model\Cache\BuildSignature;
use MageObsidian\ModernFrontendTwig\Model\Cache\LocalTemplateDigest;
use MageObsidian\ModernFrontendTwig\Model\Cache\PackageVersions;
use MageObsidian\ModernFrontendTwig\Model\Template\TemplateNamespaces;
use PHPUnit\Framework\TestCase;

/**
 * The signature is what keeps a deploy from reading templates compiled by the
 * previous one, so what matters is that it moves when — and only when — the
 * installed package set does.
 */
class BuildSignatureTest extends TestCase
{
    private ?string $scratchRoot = null;

    protected function tearDown(): void
    {
        if ($this->scratchRoot !== null && is_dir($this->scratchRoot)) {
            $this->removeTree($this->scratchRoot);
            $this->scratchRoot = null;
        }
    }

    private function signature(
        array $rawData,
        string $aliases = 'aliases',
        ?LocalTemplateDigest $localDigest = null
    ): string {
        $packageVersions = $this->createMock(PackageVersions::class);
        $packageVersions->method('getAll')->willReturn($rawData);

        $namespaces = $this->createMock(TemplateNamespaces::class);
        $namespaces->method('getSignature')->willReturn($aliases);

        return (new BuildSignature($packageVersions, $namespaces, $localDigest))->get();
    }

    private function createScratchRoot(): string
    {
        $base = dirname(__DIR__, 5) . '/.claude-tmp';
        if (!is_dir($base)) {
            mkdir($base, 0o775, true);
        }
        $root = $base . '/build-sig-' . bin2hex(random_bytes(6));
        mkdir($root, 0o775, true);

        return $this->scratchRoot = $root;
    }

    private function writeLocalFile(string $root, string $relativePath, string $contents): void
    {
        $fullPath = $root . '/' . ltrim($relativePath, '/');
        $dir = dirname($fullPath);
        if (!is_dir($dir)) {
            mkdir($dir, 0o775, true);
        }
        file_put_contents($fullPath, $contents);
    }

    private function removeTree(string $directory): void
    {
        foreach (scandir($directory) ?: [] as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            $path = $directory . '/' . $entry;
            is_dir($path) && !is_link($path) ? $this->removeTree($path) : @unlink($path);
        }
        @rmdir($directory);
    }

    private function rawData(string $version, string $reference): array
    {
        return [
            [
                'versions' => [
                    'mage-obsidian/theme-base' => ['version' => $version, 'reference' => $reference],
                    'magento/framework' => ['version' => '103.0.8.0', 'reference' => 'aaa'],
                ],
            ],
        ];
    }

    public function testIsStableForTheSamePackageSet(): void
    {
        $this->assertSame(
            $this->signature($this->rawData('3.1.0.0', 'abc')),
            $this->signature($this->rawData('3.1.0.0', 'abc'))
        );
    }

    public function testChangesWhenAPackageVersionChanges(): void
    {
        $this->assertNotSame(
            $this->signature($this->rawData('3.1.0.0', 'abc')),
            $this->signature($this->rawData('3.2.0.0', 'abc'))
        );
    }

    public function testChangesWhenOnlyTheReferenceChanges(): void
    {
        $this->assertNotSame(
            $this->signature($this->rawData('3.1.0.0', 'abc')),
            $this->signature($this->rawData('3.1.0.0', 'def'))
        );
    }

    public function testIgnoresThePackageOrderReportedByComposer(): void
    {
        $ordered = [['versions' => [
            'a/one' => ['version' => '1.0.0.0', 'reference' => 'x'],
            'b/two' => ['version' => '2.0.0.0', 'reference' => 'y'],
        ]]];
        $shuffled = [['versions' => [
            'b/two' => ['version' => '2.0.0.0', 'reference' => 'y'],
            'a/one' => ['version' => '1.0.0.0', 'reference' => 'x'],
        ]]];

        $this->assertSame($this->signature($ordered), $this->signature($shuffled));
    }

    public function testChangesWhenTheNamespaceTableChanges(): void
    {
        $this->assertNotSame(
            $this->signature($this->rawData('3.1.0.0', 'abc'), 'before'),
            $this->signature($this->rawData('3.1.0.0', 'abc'), 'after')
        );
    }

    public function testUsableAsADirectoryName(): void
    {
        $this->assertMatchesRegularExpression('/^[a-z0-9]+$/', $this->signature($this->rawData('3.1.0.0', 'abc')));
        $this->assertMatchesRegularExpression('/^[a-z0-9-]+$/', $this->signature([]));
    }

    public function testFallsBackWhenComposerRuntimeDataIsUnavailable(): void
    {
        $this->assertStringStartsWith(BuildSignature::FALLBACK . '-', $this->signature([]));
    }

    public function testTheFallbackStillTracksTheNamespaceTable(): void
    {
        $this->assertNotSame($this->signature([], 'before'), $this->signature([], 'after'));
    }

    public function testMemoizesTheResult(): void
    {
        $packageVersions = $this->createMock(PackageVersions::class);
        $packageVersions->expects($this->once())
            ->method('getAll')
            ->willReturn($this->rawData('3.1.0.0', 'abc'));

        $buildSignature = new BuildSignature($packageVersions, $this->createMock(TemplateNamespaces::class));

        $this->assertSame($buildSignature->get(), $buildSignature->get());
    }

    public function testIncludesDeterministicDigestOfLocalTwigFilesUnderAppDesignAndAppCode(): void
    {
        $root = $this->createScratchRoot();
        $this->writeLocalFile($root, 'app/design/frontend/Acme/shop/Magento_Catalog/templates/card.twig', '<div>v1</div>');
        $this->writeLocalFile($root, 'app/code/Acme/Promo/view/frontend/templates/banner.twig', '<section>p1</section>');
        $this->writeLocalFile($root, 'app/code/Acme/Promo/Model/Banner.php', '<?php class Banner {}');

        $digest = LocalTemplateDigest::forRoot($root);
        $initial = $this->signature($this->rawData('3.1.0.0', 'abc'), 'aliases', $digest);

        $this->assertSame($initial, $this->signature($this->rawData('3.1.0.0', 'abc'), 'aliases', LocalTemplateDigest::forRoot($root)));

        $this->writeLocalFile($root, 'app/code/Acme/Promo/Model/Banner.php', '<?php class Banner { public int $x = 1; }');
        $this->assertSame($initial, $this->signature($this->rawData('3.1.0.0', 'abc'), 'aliases', LocalTemplateDigest::forRoot($root)));

        $this->writeLocalFile($root, 'app/design/frontend/Acme/shop/Magento_Catalog/templates/card.twig', '<div>v2</div>');
        $afterDesignEdit = $this->signature($this->rawData('3.1.0.0', 'abc'), 'aliases', LocalTemplateDigest::forRoot($root));
        $this->assertNotSame($initial, $afterDesignEdit);

        $this->writeLocalFile($root, 'app/code/Acme/Promo/view/frontend/templates/banner.twig', '<section>p2</section>');
        $afterCodeEdit = $this->signature($this->rawData('3.1.0.0', 'abc'), 'aliases', LocalTemplateDigest::forRoot($root));
        $this->assertNotSame($afterDesignEdit, $afterCodeEdit);

        $fallbackBefore = $this->signature([], 'aliases', LocalTemplateDigest::forRoot($root));
        $this->writeLocalFile($root, 'app/code/Acme/Promo/view/frontend/templates/extra.twig', '<span>extra</span>');
        $fallbackAfter = $this->signature([], 'aliases', LocalTemplateDigest::forRoot($root));
        $this->assertStringStartsWith(BuildSignature::FALLBACK . '-', $fallbackAfter);
        $this->assertNotSame($fallbackBefore, $fallbackAfter);
    }
}
