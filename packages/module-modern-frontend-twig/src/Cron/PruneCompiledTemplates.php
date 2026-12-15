<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Cron;

use MageObsidian\ModernFrontendTwig\Model\Cache\CompiledTemplateCache;

class PruneCompiledTemplates
{
    public function __construct(
        private readonly CompiledTemplateCache $compiledTemplateCache
    ) {
    }

    public function execute(): void
    {
        $this->compiledTemplateCache->prune();
    }
}
