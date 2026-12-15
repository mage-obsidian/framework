<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Console;

use Magento\Framework\Console\CommandListInterface;
use Magento\Framework\ObjectManagerInterface;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendConfigCommand;

class BuildCommandList implements CommandListInterface
{
    public function __construct(
        private readonly ObjectManagerInterface $objectManager
    ) {
    }

    public function getCommands(): array
    {
        return [
            $this->objectManager->get(FrontendConfigCommand::class),
        ];
    }
}
