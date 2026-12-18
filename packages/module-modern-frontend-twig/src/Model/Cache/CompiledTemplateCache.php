<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Model\Cache;

use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\Exception\FileSystemException;
use Magento\Framework\Filesystem;
use Magento\Framework\Filesystem\Directory\WriteInterface;
use Throwable;

class CompiledTemplateCache
{
    public const string BASE_PATH = 'cache/twig';
    public const string GENERATION_FILE = self::BASE_PATH . '/.generation';
    public const string INITIAL_GENERATION = 'g0';
    public const int DEFAULT_GRACE_SECONDS = 3600;

    public function __construct(
        private readonly Filesystem $filesystem,
        private readonly BuildSignature $buildSignature,
        private readonly CacheTypeState $cacheTypeState
    ) {
    }

    public function getDirectory(): string|false
    {
        if (!$this->cacheTypeState->isCompilationCacheEnabled()) {
            return false;
        }

        $var = $this->varDirectory();
        $path = $this->activeRelativePath($var);

        if (!$var->isExist($path)) {
            $var->create($path);
        }

        return $var->getAbsolutePath($path);
    }

    public function clear(): void
    {
        $var = $this->varDirectory();
        $state = $this->readGenerationState($var);
        $previousPath = $this->relativePathFor($state['current']);
        $now = time();

        $retired = $state['retired'];
        if ($var->isExist($previousPath)) {
            $retired[$previousPath] = $now;
        }

        $nextGeneration = sprintf('g%d-%s', $now, bin2hex(random_bytes(4)));
        $payload = (string)json_encode([
            'current' => $nextGeneration,
            'retired' => $retired,
        ]);

        if (!$var->isExist(self::BASE_PATH)) {
            $var->create(self::BASE_PATH);
        }

        $this->writeAtomically($var, self::GENERATION_FILE, $payload);
    }

    public function prune(?int $now = null, int $graceSeconds = self::DEFAULT_GRACE_SECONDS): int
    {
        $var = $this->varDirectory();
        if (!$var->isExist(self::BASE_PATH)) {
            return 0;
        }

        $now ??= time();
        $state = $this->readGenerationState($var);
        $current = $this->relativePathFor($state['current']);
        $retired = $state['retired'];
        $pruned = 0;
        $survivingRetired = [];

        foreach ($var->search('*', self::BASE_PATH) as $entry) {
            $path = rtrim($entry, '/');
            $basename = basename($path);
            if ($basename === '' || str_starts_with($basename, '.')) {
                continue;
            }
            if ($path === $current) {
                continue;
            }

            $lastActiveAt = max($this->modifiedAt($var, $path), (int)($retired[$path] ?? 0));
            if ($graceSeconds > 0 && $lastActiveAt > 0 && ($now - $lastActiveAt) < $graceSeconds) {
                if (isset($retired[$path])) {
                    $survivingRetired[$path] = (int)$retired[$path];
                }
                continue;
            }

            try {
                $var->delete($path);
                $pruned++;
            } catch (FileSystemException) {
                if (isset($retired[$path])) {
                    $survivingRetired[$path] = (int)$retired[$path];
                }
            }
        }

        if ($survivingRetired !== $retired && $var->isExist(self::GENERATION_FILE)) {
            try {
                $this->writeAtomically(
                    $var,
                    self::GENERATION_FILE,
                    (string)json_encode(['current' => $state['current'], 'retired' => $survivingRetired])
                );
            } catch (FileSystemException) {
            }
        }

        return $pruned;
    }

    private function activeRelativePath(WriteInterface $var): string
    {
        $state = $this->readGenerationState($var);

        return $this->relativePathFor($state['current']);
    }

    private function relativePathFor(string $generation): string
    {
        return self::BASE_PATH . '/' . $this->buildSignature->get() . '-' . $generation;
    }

    private function readGenerationState(WriteInterface $var): array
    {
        if (!$var->isExist(self::GENERATION_FILE)) {
            return ['current' => self::INITIAL_GENERATION, 'retired' => []];
        }

        try {
            $raw = trim((string)$var->readFile(self::GENERATION_FILE));
        } catch (FileSystemException) {
            return ['current' => self::INITIAL_GENERATION, 'retired' => []];
        }

        if ($raw === '') {
            return ['current' => self::INITIAL_GENERATION, 'retired' => []];
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            return [
                'current' => preg_match('/^[A-Za-z0-9_-]+$/', $raw) === 1 ? $raw : self::INITIAL_GENERATION,
                'retired' => [],
            ];
        }

        $current = is_string($decoded['current'] ?? null)
            && preg_match('/^[A-Za-z0-9_-]+$/', $decoded['current']) === 1
            ? $decoded['current']
            : self::INITIAL_GENERATION;

        $retired = [];
        if (is_array($decoded['retired'] ?? null)) {
            foreach ($decoded['retired'] as $path => $timestamp) {
                if (is_string($path) && is_numeric($timestamp)) {
                    $retired[$path] = (int)$timestamp;
                }
            }
        }

        return ['current' => $current, 'retired' => $retired];
    }

    private function writeAtomically(WriteInterface $var, string $path, string $contents): void
    {
        $temporary = sprintf('%s.%s.tmp', $path, bin2hex(random_bytes(6)));
        try {
            $var->writeFile($temporary, $contents);
            $var->renameFile($temporary, $path);
        } catch (Throwable $e) {
            try {
                if ($var->isExist($temporary)) {
                    $var->delete($temporary);
                }
            } catch (FileSystemException) {
            }
            throw $e;
        }
    }

    private function modifiedAt(WriteInterface $var, string $path): int
    {
        try {
            return (int)($var->stat($path)['mtime'] ?? 0);
        } catch (FileSystemException) {
            return 0;
        }
    }

    private function varDirectory(): WriteInterface
    {
        return $this->filesystem->getDirectoryWrite(DirectoryList::VAR_DIR);
    }
}
