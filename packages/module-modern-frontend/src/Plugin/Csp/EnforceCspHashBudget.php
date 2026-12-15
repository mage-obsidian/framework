<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontend\Plugin\Csp;

use Magento\Csp\Api\Data\PolicyInterface;
use Magento\Csp\Model\Collector\DynamicCollector;
use Magento\Csp\Model\CompositePolicyCollector;
use Magento\Csp\Model\Policy\FetchPolicy;
use MageObsidian\ModernFrontend\Service\Csp\CspHashBudget;
use MageObsidian\ModernFrontend\Service\RenderContext;
use MageObsidian\ModernFrontend\Service\Theme\ObsidianThemeDetector;

class EnforceCspHashBudget
{
    public function __construct(
        private readonly CspHashBudget $budget,
        private readonly ObsidianThemeDetector $themeDetector,
        private readonly ?RenderContext $renderContext = null
    ) {
    }

    public function aroundAdd(DynamicCollector $subject, callable $proceed, PolicyInterface $policy): void
    {
        if (!$this->themeDetector->isActive()) {
            $proceed($policy);
            return;
        }

        if ($this->renderContext?->isEmail() === true) {
            return;
        }

        if ($policy instanceof FetchPolicy) {
            $admitted = $this->budget->admit($policy);
            if ($admitted === null) {
                return;
            }
            $policy = $admitted;
        }

        $proceed($policy);
    }

    public function afterCollect(CompositePolicyCollector $subject, array $result): array
    {
        if (!$this->themeDetector->isActive()) {
            return $result;
        }

        return $this->budget->enforce($result);
    }
}
