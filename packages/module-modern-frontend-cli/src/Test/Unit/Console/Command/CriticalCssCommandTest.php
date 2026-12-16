<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console\Command;

use MageObsidian\ModernFrontendCli\Console\Command\CriticalCssCommand;
use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\App\State;
use Magento\Framework\Filesystem\DriverInterface;
use Magento\Framework\HTTP\Client\Curl;
use Magento\Framework\View\Asset\Repository as AssetRepository;
use Magento\Store\Api\Data\StoreInterface;
use Magento\Store\Model\App\Emulation;
use Magento\Store\Model\StoreManagerInterface;
use MageObsidian\ModernFrontend\Model\Config\ConfigProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

class CriticalCssCommandTest extends TestCase
{
    private function command(): CriticalCssCommand
    {
        return (new \ReflectionClass(CriticalCssCommand::class))->newInstanceWithoutConstructor();
    }

    private function page(string $bodyClass): string
    {
        return "<html><head></head><body data-container=\"body\" class=\"{$bodyClass}\"><h1>x</h1></body></html>";
    }

    public function testAcceptsThePageWhoseBodyCarriesTheHandle(): void
    {
        $html = $this->page('checkout-index-index page-layout-1column');

        $this->assertTrue($this->command()->servesHandle($html, 'checkout_index_index'));
    }

    public function testRejectsAPageThatRedirectedToAnotherHandle(): void
    {
        $html = $this->page('checkout-cart-index page-layout-1column');

        $this->assertFalse($this->command()->servesHandle($html, 'checkout_index_index'));
    }

    public function testDoesNotMatchAHandleThatIsMerelyAPrefixOfAClass(): void
    {
        $html = $this->page('checkout-index-index-something');

        $this->assertFalse($this->command()->servesHandle($html, 'checkout_index_index'));
    }

    public function testReadsSingleQuotedAndMultilineBodyTags(): void
    {
        $html = "<body data-container=\"body\"\n        class='cms-home cms-index-index page-layout-1column'>";

        $this->assertTrue($this->command()->servesHandle($html, 'cms_index_index'));
    }

    public function testAcceptsMarkupWithoutABodyClassRatherThanBlockingTheRun(): void
    {
        $this->assertTrue($this->command()->servesHandle('<html><body></body></html>', 'cms_index_index'));
        $this->assertTrue($this->command()->servesHandle('no markup at all', 'cms_index_index'));
        $this->assertTrue($this->command()->servesHandle($this->page(''), 'cms_index_index'));
    }

    public function testWritesTheCriticalCssIntoTheThemeSourcesNotTheViteOutput(): void
    {
        $this->assertSame(
            '/r/app/design/frontend/Acme/shop/web/critical/cms_index_index.css',
            CriticalCssCommand::criticalPathFor('/r/app/design/frontend/Acme/shop/web/generated/css/style.css', 'cms_index_index')
        );
    }

    public function testRunsInProductionModeInsteadOfRefusingByDeployMode(): void
    {
        $state = $this->createMock(State::class);
        $state->method('getMode')->willReturn(State::MODE_PRODUCTION);
        $state->expects($this->once())->method('emulateAreaCode')->willReturn(42);
        $store = $this->createStub(StoreInterface::class);
        $store->method('getId')->willReturn(1);
        $storeManager = $this->createStub(StoreManagerInterface::class);
        $storeManager->method('getDefaultStoreView')->willReturn($store);

        $command = new CriticalCssCommand(
            $state,
            $this->createStub(Emulation::class),
            $storeManager,
            $this->createStub(AssetRepository::class),
            $this->createStub(ConfigProvider::class),
            $this->createStub(Curl::class),
            $this->createStub(DriverInterface::class),
            $this->createStub(DirectoryList::class)
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute([]));
        $this->assertStringNotContainsString('outside production mode', $tester->getDisplay());
        $this->assertStringContainsString('42 bytes written', $tester->getDisplay());
    }
}
