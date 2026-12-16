<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Template;

use Magento\Framework\App\Request\Http;
use Magento\Framework\View\Helper\SecureHtmlRenderer;
use MageObsidian\ModernFrontend\Service\Csp\InlineStylePolicy;
use MageObsidian\ModernFrontendTwig\Model\Template\StyleTag;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

class StyleTagTest extends TestCase
{
    private SecureHtmlRenderer&MockObject $secureRenderer;

    private StyleTag $styleTag;

    protected function setUp(): void
    {
        $this->secureRenderer = $this->createMock(SecureHtmlRenderer::class);
        $this->styleTag = new StyleTag($this->secureRenderer, $this->policy(false));
    }

    public function testItRendersTheStylesheetThroughTheSecureRenderer(): void
    {
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('style', ['data-type' => 'criticalCss'], '[v-cloak]{display:none}', false)
            ->willReturn('<style data-type="criticalCss">[v-cloak]{display:none}</style>');

        $this->assertSame(
            '<style data-type="criticalCss">[v-cloak]{display:none}</style>',
            $this->styleTag->inline('[v-cloak]{display:none}', ['data-type' => 'criticalCss'])
        );
    }

    public function testItBuildsOneStylesheetFromEverySelector(): void
    {
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('style', [], '.a{color:red}.b{width:40%}', false)
            ->willReturn('<style>…</style>');

        $this->assertSame(
            '<style>…</style>',
            $this->styleTag->rules(['.a' => 'color:red', '.b' => ' width:40%; '])
        );
    }

    public function testItSkipsARuleWithNoSelectorOrNoDeclarations(): void
    {
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('style', [], '.a{color:red}', false)
            ->willReturn('<style>.a{color:red}</style>');

        $this->assertSame(
            '<style>.a{color:red}</style>',
            $this->styleTag->rules(['.a' => 'color:red', ' ' => 'color:blue', '.b' => '   '])
        );
    }

    public function testARuleSetWithNothingInItEmitsNoElement(): void
    {
        $this->secureRenderer->expects($this->never())->method('renderTag');

        $this->assertSame('', $this->styleTag->rules(['.a' => '', '.b' => ';']));
    }

    public function testItEmitsNothingForAnEmptyStylesheet(): void
    {
        $this->secureRenderer->expects($this->never())->method('renderTag');

        $this->assertSame('', $this->styleTag->inline("  \n "));
    }

    public function testAPageThatAllowsInlineStylesAdoptsTheSheetFromANoncedScriptInstead(): void
    {
        $captured = null;
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('script', [], $this->callback(function (string $js) use (&$captured): bool {
                $captured = $js;

                return true;
            }), false)
            ->willReturn('<script>…</script>');

        $styleTag = new StyleTag($this->secureRenderer, $this->policy(true));

        $this->assertSame('<script>…</script>', $styleTag->inline('[v-cloak]{display:none}', ['data-type' => 'criticalCss']));
        $this->assertStringContainsString('adoptedStyleSheets', $captured);
        $this->assertStringContainsString('"[v-cloak]{display:none}"', $captured);
        $this->assertStringContainsString('{"data-type":"criticalCss"}', $captured);
    }

    public function testAnAdoptedSheetCannotCloseTheScriptItTravelsIn(): void
    {
        $captured = null;
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('script', [], $this->callback(function (string $js) use (&$captured): bool {
                $captured = $js;

                return true;
            }), false)
            ->willReturn('');

        (new StyleTag($this->secureRenderer, $this->policy(true)))->inline('a::after{content:"</script><b>"}');

        $this->assertStringNotContainsString('</script>', $captured);
        $this->assertStringNotContainsString('<b>', $captured);
    }

    public function testAdoptPendingEmitsOneNoncedScriptThroughTheSecureRenderer(): void
    {
        $captured = null;
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('script', [], $this->callback(function (string $js) use (&$captured): bool {
                $captured = $js;

                return true;
            }), false)
            ->willReturn('<script nonce="n">…</script>');

        $this->assertSame('<script nonce="n">…</script>', $this->styleTag->adoptPending());
        $this->assertStringContainsString('template[data-mage-obsidian-style]', $captured);
        $this->assertStringContainsString('adoptedStyleSheets', $captured);
        $this->assertStringContainsString('removeChild', $captured);
        $this->assertStringNotContainsString('</script>', $captured);
    }

    public function testAdoptPendingLeavesTemplatesInPlaceWhenConstructableSheetsAreMissing(): void
    {
        $captured = null;
        $this->secureRenderer->method('renderTag')
            ->willReturnCallback(function (string $tag, array $attributes, string $js) use (&$captured): string {
                $captured = $js;

                return '';
            });

        $this->styleTag->adoptPending();

        $this->assertMatchesRegularExpression(
            '/typeof S!=="function"\|\|!\("adoptedStyleSheets" in d\)\)\{return;\}/',
            $captured
        );
        $this->assertLessThan(strpos($captured, 'removeChild'), strpos($captured, 'return;'));
    }

    public function testPerElementRulesFollowThePageToo(): void
    {
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('script', [], $this->stringContains('.a{color:red}'), false)
            ->willReturn('<script>…</script>');

        $this->assertSame(
            '<script>…</script>',
            (new StyleTag($this->secureRenderer, $this->policy(true)))->rules(['.a' => 'color:red'])
        );
    }

    public function testEmitsDataAttributeCarrierWithoutSecureRendererWhenEsiFlagIsSet(): void
    {
        $this->secureRenderer->expects($this->never())->method('renderTag');

        $output = $this->styleTag->inline(
            '.primary-nav{--cols:4}a::after{content:"\"x\""}',
            ['data-origin' => 'primary-nav', 'onclick' => 'alert(1)'],
            true
        );

        $this->assertSame(
            '<template data-mage-obsidian-style=".primary-nav{--cols:4}a::after{content:&quot;\&quot;x\&quot;&quot;}" data-origin="primary-nav"></template>',
            $output
        );
    }

    public function testDetectsPageCacheEsiSubrequestAutomatically(): void
    {
        $this->secureRenderer->expects($this->never())->method('renderTag');

        $request = $this->createStub(Http::class);
        $request->method('getFullActionName')->willReturn('page_cache_block_esi');
        $request->method('getPathInfo')->willReturn('/page_cache/block/esi/');

        $styleTag = new StyleTag($this->secureRenderer, $this->policy(false), $request);

        $this->assertSame(
            '<template data-mage-obsidian-style=".nav-item{display:flex}"></template>',
            $styleTag->rules(['.nav-item' => 'display:flex'])
        );
    }

    public function testSupportsScopedWithEsiContextAndRestoresNormalModeAfterwards(): void
    {
        $this->secureRenderer->expects($this->once())
            ->method('renderTag')
            ->with('style', [], '.outside{color:blue}', false)
            ->willReturn('<style>.outside{color:blue}</style>');

        $inside = $this->styleTag->withEsiContext(
            fn (): string => $this->styleTag->inline('.inside{color:green}')
        );
        $outside = $this->styleTag->inline('.outside{color:blue}');

        $this->assertSame('<template data-mage-obsidian-style=".inside{color:green}"></template>', $inside);
        $this->assertSame('<style>.outside{color:blue}</style>', $outside);
    }

    private function policy(bool $allowsInline): InlineStylePolicy
    {
        $policy = $this->createStub(InlineStylePolicy::class);
        $policy->method('allowsInlineStyles')->willReturn($allowsInline);

        return $policy;
    }
}
