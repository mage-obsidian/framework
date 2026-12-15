<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console;

use Magento\Framework\Console\CommandLocator;
use Magento\Framework\ObjectManagerInterface;
use MageObsidian\ModernFrontendCli\Console\BuildCommandList;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendConfigCommand;
use PHPUnit\Framework\TestCase;

class BuildCommandListTest extends TestCase
{
    public function testReturnsFrontendConfigCommandForDbLessBuildPhase(): void
    {
        $command = $this->createStub(FrontendConfigCommand::class);
        $objectManager = $this->createMock(ObjectManagerInterface::class);
        $objectManager->expects($this->once())
            ->method('get')
            ->with(FrontendConfigCommand::class)
            ->willReturn($command);

        $list = new BuildCommandList($objectManager);

        $this->assertSame([$command], $list->getCommands());
    }

    public function testCliCommandsFileRegistersBuildCommandListAndIsAutoloaded(): void
    {
        require __DIR__ . '/../../../cli_commands.php';

        $this->assertContains(BuildCommandList::class, CommandLocator::getCommands());

        $composer = json_decode(
            (string)file_get_contents(__DIR__ . '/../../../../composer.json'),
            true,
            512,
            JSON_THROW_ON_ERROR
        );
        $this->assertContains('src/cli_commands.php', $composer['autoload']['files'] ?? []);

        $diXml = (string)file_get_contents(__DIR__ . '/../../../etc/di.xml');
        $this->assertStringNotContainsString(FrontendConfigCommand::class, $diXml);
    }
}
