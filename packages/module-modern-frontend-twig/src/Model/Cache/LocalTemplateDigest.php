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

class LocalTemplateDigest
{
    private const array LOCAL_DIRECTORIES = [
        'app/design',
        'app/code',
    ];

    public function __construct(
        private readonly ?DirectoryList $directoryList = null,
        private readonly ?string $rootPath = null
    ) {
    }

    public static function forRoot(string $rootPath): self
    {
        return new self(null, $rootPath);
    }

    public function get(): string
    {
        $root = $this->resolveRoot();
        if ($root === null || $root === '' || !is_dir($root)) {
            return '';
        }

        $root = rtrim(str_replace('\\', '/', $root), '/');
        $files = [];

        foreach (self::LOCAL_DIRECTORIES as $relativeDir) {
            $baseDir = $root . '/' . $relativeDir;
            if (!is_dir($baseDir)) {
                continue;
            }
            $visited = [];
            $this->collectTwigFiles($baseDir, $relativeDir, $files, $visited);
        }

        if ($files === []) {
            return '';
        }

        ksort($files);

        return hash('xxh128', (string)json_encode($files));
    }

    private function resolveRoot(): ?string
    {
        if ($this->rootPath !== null) {
            return $this->rootPath;
        }

        return $this->directoryList?->getRoot();
    }

    private function collectTwigFiles(string $directory, string $relativePrefix, array &$files, array &$visited): void
    {
        $realDir = realpath($directory);
        $visitKey = $realDir !== false ? $realDir : $directory;
        if (isset($visited[$visitKey])) {
            return;
        }
        $visited[$visitKey] = true;

        $entries = @scandir($directory);
        if (!is_array($entries)) {
            return;
        }

        sort($entries);
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }

            $fullPath = $directory . '/' . $entry;
            $relativePath = $relativePrefix . '/' . $entry;

            if (is_dir($fullPath)) {
                $this->collectTwigFiles($fullPath, $relativePath, $files, $visited);
                continue;
            }

            if (is_file($fullPath) && str_ends_with($entry, '.twig')) {
                $digest = @hash_file('xxh128', $fullPath);
                if ($digest !== false) {
                    $files[$relativePath] = $digest;
                }
            }
        }
    }
}
