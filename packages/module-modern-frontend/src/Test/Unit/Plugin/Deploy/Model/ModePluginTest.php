<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontend\Test\Unit\Plugin\Deploy\Model;

use Magento\Deploy\Model\Mode;
use MageObsidian\ModernFrontend\Model\Deploy\ConsoleOutputProvider;
use MageObsidian\ModernFrontend\Plugin\Deploy\Model\ModePlugin;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Output\BufferedOutput;

final class ModePluginTest extends TestCase
{
    public function testAdvisesThroughTheProvidedOutputAndKeepsTheResult(): void
    {
        $output = new BufferedOutput();
        $provider = $this->createStub(ConsoleOutputProvider::class);
        $provider->method('get')->willReturn($output);

        $result = (new ModePlugin($provider))->afterEnableProductionMode($this->createStub(Mode::class), 'done');

        $this->assertSame('done', $result);
        $this->assertStringContainsString('HMR is forced off in production.', $output->fetch());
    }
}
