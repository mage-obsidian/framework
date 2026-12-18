<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Cache;

use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\Exception\FileSystemException;
use Magento\Framework\Filesystem;
use Magento\Framework\Filesystem\Directory\WriteInterface;
use MageObsidian\ModernFrontendTwig\Model\Cache\BuildSignature;
use MageObsidian\ModernFrontendTwig\Model\Cache\CacheTypeState;
use MageObsidian\ModernFrontendTwig\Model\Cache\CompiledTemplateCache;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

class CompiledTemplateCacheTest extends TestCase
{
    private const string SIGNATURE = 'sig1';
    private const string INITIAL_DIR = CompiledTemplateCache::BASE_PATH . '/' . self::SIGNATURE . '-' . CompiledTemplateCache::INITIAL_GENERATION;

    private WriteInterface&MockObject $varDirectory;
    private CacheTypeState&MockObject $cacheTypeState;
    private array $files = [];
    private array $directories = [];
    private array $mtimes = [];
    private array $deleted = [];

    protected function setUp(): void
    {
        $this->files = [];
        $this->directories = [];
        $this->mtimes = [];
        $this->deleted = [];

        $this->varDirectory = $this->createMock(WriteInterface::class);
        $this->varDirectory->method('getAbsolutePath')
            ->willReturnCallback(static fn(string $path): string => '/var/www/var/' . $path);
        $this->varDirectory->method('isExist')
            ->willReturnCallback(function (string $path): bool {
                $normalized = rtrim($path, '/');

                return isset($this->files[$normalized]) || isset($this->directories[$normalized]);
            });
        $this->varDirectory->method('create')
            ->willReturnCallback(function (string $path): bool {
                $normalized = rtrim($path, '/');
                $this->directories[$normalized] = true;
                if (str_starts_with($normalized, CompiledTemplateCache::BASE_PATH . '/')) {
                    $this->directories[CompiledTemplateCache::BASE_PATH] = true;
                }

                return true;
            });
        $this->varDirectory->method('writeFile')
            ->willReturnCallback(function (string $path, string $contents): int {
                $this->files[$path] = $contents;

                return strlen($contents);
            });
        $this->varDirectory->method('renameFile')
            ->willReturnCallback(function (string $from, string $to): bool {
                $this->files[$to] = $this->files[$from] ?? '';
                unset($this->files[$from]);

                return true;
            });
        $this->varDirectory->method('readFile')
            ->willReturnCallback(fn(string $path): string => $this->files[$path] ?? '');
        $this->varDirectory->method('delete')
            ->willReturnCallback(function (string $path): bool {
                $normalized = rtrim($path, '/');
                $this->deleted[] = $normalized;
                unset($this->files[$normalized], $this->directories[$normalized]);

                return true;
            });
        $this->varDirectory->method('search')
            ->willReturnCallback(function (string $pattern, string $base): array {
                $entries = [];
                $prefix = rtrim($base, '/') . '/';
                foreach (array_keys($this->directories + $this->files) as $item) {
                    if (str_starts_with($item, $prefix)) {
                        $rest = substr($item, strlen($prefix));
                        if ($rest !== '' && !str_contains($rest, '/')) {
                            $entries[$prefix . $rest] = true;
                        }
                    }
                }

                return array_keys($entries);
            });
        $this->varDirectory->method('stat')
            ->willReturnCallback(function (string $path): array {
                $normalized = rtrim($path, '/');
                if (!array_key_exists($normalized, $this->mtimes) || $this->mtimes[$normalized] === null) {
                    throw new FileSystemException(__('gone'));
                }

                return ['mtime' => $this->mtimes[$normalized]];
            });

        $this->cacheTypeState = $this->createMock(CacheTypeState::class);
        $this->cacheTypeState->method('isCompilationCacheEnabled')->willReturn(true);
    }

    private function cache(string $signature = self::SIGNATURE): CompiledTemplateCache
    {
        $filesystem = $this->createMock(Filesystem::class);
        $filesystem->method('getDirectoryWrite')
            ->with(DirectoryList::VAR_DIR)
            ->willReturn($this->varDirectory);

        $buildSignature = $this->createMock(BuildSignature::class);
        $buildSignature->method('get')->willReturn($signature);

        return new CompiledTemplateCache($filesystem, $buildSignature, $this->cacheTypeState);
    }

    public function testScopesTheDirectoryToTheCurrentBuildAndInitialGeneration(): void
    {
        $this->assertSame('/var/www/var/' . self::INITIAL_DIR, $this->cache()->getDirectory());
        $this->assertArrayHasKey(self::INITIAL_DIR, $this->directories);
    }

    public function testDisablingTheCacheTypeTurnsCompilationCachingOff(): void
    {
        $this->cacheTypeState = $this->createMock(CacheTypeState::class);
        $this->cacheTypeState->method('isCompilationCacheEnabled')->willReturn(false);

        $this->assertFalse($this->cache()->getDirectory());
        $this->assertSame([], $this->directories);
    }

    public function testClearSwitchesToANewGenerationDirectoryWithoutDeletingActiveTemplates(): void
    {
        $cache = $this->cache();
        $firstDirectory = $cache->getDirectory();

        $cache->clear();

        $this->assertSame([], $this->deleted);
        $this->assertArrayHasKey(self::INITIAL_DIR, $this->directories);

        $secondDirectory = $cache->getDirectory();
        $this->assertIsString($secondDirectory);
        $this->assertNotSame($firstDirectory, $secondDirectory);
        $this->assertMatchesRegularExpression('#^/var/www/var/cache/twig/sig1-g\d+-[0-9a-f]{8}$#', $secondDirectory);
        $this->assertSame([], $this->deleted);
    }

    public function testGetDirectoryDoesNotDeletePreviousBuildsOnTheRequestPath(): void
    {
        $this->directories[CompiledTemplateCache::BASE_PATH] = true;
        $this->directories[CompiledTemplateCache::BASE_PATH . '/sig0-g0'] = true;
        $this->mtimes[CompiledTemplateCache::BASE_PATH . '/sig0-g0'] = 100;

        $directory = $this->cache('sig1')->getDirectory();

        $this->assertSame('/var/www/var/cache/twig/sig1-g0', $directory);
        $this->assertSame([], $this->deleted);
    }

    public function testPruneKeepsActiveGenerationAndGraceWindowGenerationsWhileDeletingExpiredOnes(): void
    {
        $now = 10_000;
        $this->directories[CompiledTemplateCache::BASE_PATH] = true;
        $this->directories['cache/twig/sig1-g3'] = true;
        $this->directories['cache/twig/sig1-g2'] = true;
        $this->directories['cache/twig/sig1-g1'] = true;
        $this->directories['cache/twig/sig0-g0'] = true;

        $this->mtimes['cache/twig/sig1-g3'] = 1_000;
        $this->mtimes['cache/twig/sig1-g2'] = 1_000;
        $this->mtimes['cache/twig/sig1-g1'] = 1_000;
        $this->mtimes['cache/twig/sig0-g0'] = 9_850;

        $this->files[CompiledTemplateCache::GENERATION_FILE] = (string)json_encode([
            'current' => 'g3',
            'retired' => [
                'cache/twig/sig1-g2' => 9_900,
                'cache/twig/sig1-g1' => 9_000,
            ],
        ]);

        $pruned = $this->cache('sig1')->prune($now, 300);

        $this->assertSame(1, $pruned);
        $this->assertSame(['cache/twig/sig1-g1'], $this->deleted);
        $this->assertArrayHasKey('cache/twig/sig1-g3', $this->directories);
        $this->assertArrayHasKey('cache/twig/sig1-g2', $this->directories);
        $this->assertArrayHasKey('cache/twig/sig0-g0', $this->directories);
        $this->assertArrayHasKey(CompiledTemplateCache::GENERATION_FILE, $this->files);
    }

    public function testPruneDeletesRetiredAndOldBuildsOnceGracePeriodExpires(): void
    {
        $now = 20_000;
        $this->directories[CompiledTemplateCache::BASE_PATH] = true;
        $this->directories['cache/twig/sig1-g2'] = true;
        $this->directories['cache/twig/sig1-g1'] = true;
        $this->directories['cache/twig/sig0-g0'] = true;

        $this->mtimes['cache/twig/sig1-g2'] = 10_000;
        $this->mtimes['cache/twig/sig1-g1'] = 10_000;
        $this->mtimes['cache/twig/sig0-g0'] = null;

        $this->files[CompiledTemplateCache::GENERATION_FILE] = (string)json_encode([
            'current' => 'g2',
            'retired' => [
                'cache/twig/sig1-g1' => 19_000,
            ],
        ]);

        $pruned = $this->cache('sig1')->prune($now, 300);

        $this->assertSame(2, $pruned);
        sort($this->deleted);
        $this->assertSame(['cache/twig/sig0-g0', 'cache/twig/sig1-g1'], $this->deleted);
        $this->assertArrayHasKey('cache/twig/sig1-g2', $this->directories);
    }

    public function testPruneKeepsABuildServedWithinTheLastHourByDefault(): void
    {
        $now = 100_000;
        $this->directories[CompiledTemplateCache::BASE_PATH] = true;
        $this->directories['cache/twig/sig1-g0'] = true;
        $this->directories['cache/twig/sig0-g0'] = true;
        $this->directories['cache/twig/sig-1-g0'] = true;

        $this->mtimes['cache/twig/sig1-g0'] = 1_000;
        $this->mtimes['cache/twig/sig0-g0'] = $now - 3_000;
        $this->mtimes['cache/twig/sig-1-g0'] = $now - 3_700;

        $pruned = $this->cache('sig1')->prune($now);

        $this->assertSame(3_600, CompiledTemplateCache::DEFAULT_GRACE_SECONDS);
        $this->assertSame(1, $pruned);
        $this->assertSame(['cache/twig/sig-1-g0'], $this->deleted);
        $this->assertArrayHasKey('cache/twig/sig0-g0', $this->directories);
    }

    public function testClearReportsAFailureInsteadOfPretendingItWorked(): void
    {
        $failingVar = $this->createMock(WriteInterface::class);
        $failingVar->method('isExist')->willReturn(false);
        $failingVar->method('create')->willReturn(true);
        $failingVar->method('writeFile')->willThrowException(new FileSystemException(__('denied')));

        $filesystem = $this->createMock(Filesystem::class);
        $filesystem->method('getDirectoryWrite')->willReturn($failingVar);
        $buildSignature = $this->createMock(BuildSignature::class);
        $buildSignature->method('get')->willReturn(self::SIGNATURE);

        $cache = new CompiledTemplateCache($filesystem, $buildSignature, $this->cacheTypeState);

        $this->expectException(FileSystemException::class);

        $cache->clear();
    }
}
