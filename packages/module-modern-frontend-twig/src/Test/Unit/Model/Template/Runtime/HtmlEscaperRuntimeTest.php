<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Template\Runtime;

use Magento\Framework\Escaper;
use MageObsidian\ModernFrontendTwig\Model\Template\Runtime\HtmlEscaperRuntime;
use PHPUnit\Framework\TestCase;
use Twig\Markup;
use Twig\Runtime\EscaperRuntime;

class HtmlEscaperRuntimeTest extends TestCase
{
    public function testPreservesTwigMarkupWhenAutoescaping(): void
    {
        if (!class_exists(Markup::class)) {
            $this->markTestSkipped('Twig is not installed in this runtime.');
        }

        $magentoEscaper = $this->createMock(Escaper::class);
        $magentoEscaper->expects($this->never())->method('escapeHtml');

        $runtime = new HtmlEscaperRuntime(new EscaperRuntime(), $magentoEscaper);

        $this->assertSame(
            '<span class="nav">Catalog</span>',
            $runtime->escape(new Markup('<span class="nav">Catalog</span>', 'UTF-8'), 'html', 'UTF-8', true)
        );
    }

    public function testEscapesTwigMarkupWhenExplicitlyEscapedWithoutAutoescape(): void
    {
        if (!class_exists(Markup::class)) {
            $this->markTestSkipped('Twig is not installed in this runtime.');
        }

        $magentoEscaper = $this->createMock(Escaper::class);
        $magentoEscaper->expects($this->once())
            ->method('escapeHtml')
            ->with('<b>hi</b>')
            ->willReturn('&lt;b&gt;hi&lt;/b&gt;');

        $runtime = new HtmlEscaperRuntime(new EscaperRuntime(), $magentoEscaper);

        $this->assertSame(
            '&lt;b&gt;hi&lt;/b&gt;',
            $runtime->escape(new Markup('<b>hi</b>', 'UTF-8'), 'html', 'UTF-8', false)
        );
    }
}
