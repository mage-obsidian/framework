<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\ExitGate;

use PharData;
use RecursiveIteratorIterator;
use Throwable;

final class PharArchiveInspector implements ArchiveInspectorInterface
{
    public function entries(string $archivePath): array
    {
        if (!is_file($archivePath)) {
            return [];
        }

        try {
            $archive = new PharData($archivePath);
            $prefix = 'phar://' . $archivePath . '/';
            $entries = [];
            foreach (new RecursiveIteratorIterator($archive) as $file) {
                $entries[] = ltrim(substr($file->getPathname(), strlen($prefix)), '/');
            }
            sort($entries);

            return $entries;
        } catch (Throwable) {
            return [];
        }
    }
}
