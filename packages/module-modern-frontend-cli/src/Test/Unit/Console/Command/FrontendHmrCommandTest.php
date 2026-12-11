<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console\Command;

use MageObsidian\ModernFrontend\Model\Config\ConfigProvider;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendHmrCommand;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\App\Config\Storage\WriterInterface;
use Magento\Framework\App\State;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Tester\CommandTester;

final class FrontendHmrCommandTest extends TestCase
{
    protected function setUp(): void
    {
        if (!class_exists(ConfigProvider::class)) {
            $this->markTestSkipped('the framework package is not installed beside this one');
        }
    }

    public static function modesThatIgnoreHmr(): array
    {
        return [
            'default' => [State::MODE_DEFAULT],
            'production' => [State::MODE_PRODUCTION],
        ];
    }

    #[DataProvider('modesThatIgnoreHmr')]
    public function testShowWarnsThatAnEnabledFlagIsIgnoredOutsideDeveloperMode(string $mode): void
    {
        $output = $this->show($mode, true);

        $this->assertStringContainsString('will be ignored because the system is in ' . $mode . ' mode', $output);
    }

    public function testShowDoesNotWarnInDeveloperMode(): void
    {
        $output = $this->show(State::MODE_DEVELOPER, true);

        $this->assertStringNotContainsString('will be ignored', $output);
    }

    private function show(string $mode, bool $enabled): string
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn($mode);
        $scopeConfig = $this->createStub(ScopeConfigInterface::class);
        $scopeConfig->method('getValue')->willReturn($enabled ? '1' : '0');

        $tester = new CommandTester(
            new FrontendHmrCommand($state, $scopeConfig, $this->createStub(WriterInterface::class))
        );
        $tester->execute(['--show' => true]);

        return preg_replace('/\s+/', ' ', $tester->getDisplay());
    }
}
