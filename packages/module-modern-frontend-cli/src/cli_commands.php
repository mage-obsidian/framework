<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

use Magento\Framework\Console\CommandLocator;
use MageObsidian\ModernFrontendCli\Console\BuildCommandList;

if (
    PHP_SAPI === 'cli'
    && class_exists(CommandLocator::class)
    && !in_array(BuildCommandList::class, CommandLocator::getCommands(), true)
) {
    CommandLocator::register(BuildCommandList::class);
}
