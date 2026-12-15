<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Cron;

use MageObsidian\ModernFrontendTwig\Cron\PruneCompiledTemplates;
use MageObsidian\ModernFrontendTwig\Model\Cache\CompiledTemplateCache;
use PHPUnit\Framework\TestCase;

class PruneCompiledTemplatesTest extends TestCase
{
    public function testDelegatesToCompiledTemplateCachePrune(): void
    {
        $cache = $this->createMock(CompiledTemplateCache::class);
        $cache->expects($this->once())->method('prune')->willReturn(2);

        (new PruneCompiledTemplates($cache))->execute();
    }
}
