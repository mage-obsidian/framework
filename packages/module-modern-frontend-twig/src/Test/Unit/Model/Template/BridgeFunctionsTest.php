<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Template;

use LogicException;
use MageObsidian\ModernFrontendTwig\Model\Template\BridgeFunctions;
use PHPUnit\Framework\TestCase;

/**
 * Pure unit test for the Twig→block delegations. Needs neither Magento nor
 * Twig, so it runs in the standalone CI suite. The block is a duck-typed stub.
 */
class BridgeFunctionsTest extends TestCase
{
    private BridgeFunctions $bridge;

    protected function setUp(): void
    {
        $this->bridge = new BridgeFunctions();
    }

    public function testRenderVueDelegatesWithComponentNameAndProps(): void
    {
        $block = new class {
            public array $lastCall = [];
            public function renderVueComponent(string $name, array $props = []): string
            {
                $this->lastCall = [$name, $props];
                return '<div data-island="' . $name . '"></div>';
            }
        };

        $html = $this->bridge->renderVue($block, 'Vendor::Card', ['label' => 'Hi']);

        $this->assertSame('<div data-island="Vendor::Card"></div>', $html);
        $this->assertSame(['Vendor::Card', ['label' => 'Hi']], $block->lastCall);
    }

    public function testChildHtmlDelegatesAliasAndCacheFlag(): void
    {
        $block = new class {
            public array $lastCall = [];
            public function getChildHtml(string $alias = '', bool $useCache = true): string
            {
                $this->lastCall = [$alias, $useCache];
                return 'child';
            }
        };

        $this->assertSame('child', $this->bridge->childHtml($block, 'footer', false));
        $this->assertSame(['footer', false], $block->lastCall);
    }

    public function testHeroIconDelegatesWithDefaults(): void
    {
        $block = new class {
            public array $lastCall = [];
            public function getHeroIcon(string $name, string $set = 'solid', string $size = '24'): string
            {
                $this->lastCall = [$name, $set, $size];
                return 'svg';
            }
        };

        $this->assertSame('svg', $this->bridge->heroIcon($block, 'check'));
        $this->assertSame(['check', 'solid', '24'], $block->lastCall);
    }

    public function testHeroIconForwardsInlineFlagWhenRequested(): void
    {
        $block = new class {
            public array $lastCall = [];
            public function getHeroIcon(
                string $name,
                string $set = 'solid',
                string $size = '24',
                string $class = '',
                bool $inline = false
            ): string {
                $this->lastCall = [$name, $set, $size, $class, $inline];
                return 'svg';
            }
        };

        $this->assertSame('svg', $this->bridge->heroIcon($block, 'bars-3', 'outline', '24', 'h-6', true));
        $this->assertSame(['bars-3', 'outline', '24', 'h-6', true], $block->lastCall);

        $this->assertSame('svg', $this->bridge->heroIcon($block, 'bars-3'));
        $this->assertSame(['bars-3', 'solid', '24', '', false], $block->lastCall);
    }

    public function testHeroIconKeepsLegacyBlocksWorkingWithoutInline(): void
    {
        $block = new class {
            public array $lastCall = [];
            public function getHeroIcon(string $name, string $set = 'solid', string $size = '24', string $class = ''): string
            {
                $this->lastCall = [$name, $set, $size, $class];
                return 'svg';
            }
        };

        $this->assertSame('svg', $this->bridge->heroIcon($block, 'check', 'solid', '24', '', false));
        $this->assertSame(['check', 'solid', '24', ''], $block->lastCall);
    }

    public function testJsonLdDelegatesTypeAndData(): void
    {
        $block = new class {
            public array $lastCall = [];
            public function renderJsonLd(string $type, array $data = []): string
            {
                $this->lastCall = [$type, $data];
                return '<script type="application/ld+json">{}</script>';
            }
        };

        $html = $this->bridge->jsonLd($block, 'FAQPage', ['mainEntity' => []]);

        $this->assertSame('<script type="application/ld+json">{}</script>', $html);
        $this->assertSame(['FAQPage', ['mainEntity' => []]], $block->lastCall);
    }

    public function testJsonLdThrowsActionableErrorOnUnsupportedBlock(): void
    {
        $block = new class {
            public function getChildHtml(string $alias = '', bool $useCache = true): string
            {
                return '';
            }
        };

        $this->expectException(LogicException::class);
        $this->expectExceptionMessageMatches('/json_ld.*renderJsonLd/');
        $this->bridge->jsonLd($block, 'FAQPage');
    }



    public function testUrlHelpersDelegate(): void
    {
        $block = new class {
            public function getViteFileUrl(string $path): string
            {
                return '/static/' . $path;
            }
            public function resolveComponentPath(string $name): string
            {
                return '/static/components/' . $name;
            }
            public function getViewFileUrl(string $fileId, array $params = []): string
            {
                return '/view/' . $fileId;
            }
        };

        $this->assertSame('/static/lib/vue.js', $this->bridge->viteUrl($block, 'lib/vue.js'));
        $this->assertSame('/static/components/Vendor::Card', $this->bridge->componentPath($block, 'Vendor::Card'));
        $this->assertSame('/view/logo.svg', $this->bridge->viewFileUrl($block, 'logo.svg'));
    }

    public function testRenderVueForwardsABooleanOrAStrategyName(): void
    {
        $block = new class {
            public array $strategies = [];
            public function renderVueComponent(
                string $name,
                array $props = [],
                bool|string $eager = false
            ): string {
                $this->strategies[] = $eager;
                return '';
            }
        };

        $this->bridge->renderVue($block, 'Vendor::Card', [], true);
        $this->bridge->renderVue($block, 'Vendor::Card', [], 'interaction');
        $this->bridge->renderVue($block, 'Vendor::Card', eager: 'section:wishlist');

        $this->assertSame([true, 'interaction', 'section:wishlist'], $block->strategies);
    }

    public function testRenderVueThrowsActionableErrorOnUnsupportedBlock(): void
    {
        // A block without renderVueComponent (mimics a core Magento block).
        $block = new class {
            public function getChildHtml(string $alias = '', bool $useCache = true): string
            {
                return '';
            }
        };

        $this->expectException(LogicException::class);
        $this->expectExceptionMessageMatches('/render_vue.*renderVueComponent/');
        $this->bridge->renderVue($block, 'Vendor::Card');
    }
}
