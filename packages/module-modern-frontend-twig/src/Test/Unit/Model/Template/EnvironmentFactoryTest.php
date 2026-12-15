<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Template;

use Magento\Framework\App\State;
use Magento\Framework\Escaper;
use MageObsidian\ModernFrontendTwig\Model\Cache\CompiledTemplateCache;
use MageObsidian\ModernFrontendTwig\Model\Template\EnvironmentFactory;
use MageObsidian\ModernFrontendTwig\Model\Template\FilesystemLoader;
use PHPUnit\Framework\TestCase;
use Twig\Environment;
use Twig\Extension\AbstractExtension;
use Twig\Runtime\EscaperRuntime;
use Twig\Source;
use Twig\TwigFilter;

/**
 * Locks in the DI-driven extensibility of the Twig environment: extensions are
 * injected as an array (mergeable across modules), the factory rejects items
 * that are not real Twig extensions with an actionable error, and the built
 * environment stays memoized (one instance per request). Needs the Twig library
 * + Magento types, so it runs in a real Magento root (see phpunit.ci.xml).
 */
class EnvironmentFactoryTest extends TestCase
{
    protected function setUp(): void
    {
        if (!class_exists(Environment::class)) {
            $this->markTestSkipped('Twig is not installed in this runtime.');
        }
    }

    private function factory(
        array $extensions,
        string|false|null $cacheDirectory = null,
        string $mode = State::MODE_PRODUCTION,
        ?Escaper $escaper = null,
        array $templates = []
    ): EnvironmentFactory {
        $loader = $this->createMock(FilesystemLoader::class);
        if ($templates !== []) {
            $loader->method('getSourceContext')->willReturnCallback(
                static fn(string $name): Source => new Source($templates[$name] ?? '', $name)
            );
            $loader->method('getCacheKey')->willReturnCallback(static fn(string $name): string => $name);
            $loader->method('isFresh')->willReturn(true);
            $loader->method('exists')->willReturnCallback(
                static fn(string $name): bool => array_key_exists($name, $templates)
            );
        }
        $compiledCache = $this->createMock(CompiledTemplateCache::class);
        $compiledCache->method('getDirectory')->willReturn($cacheDirectory ?? false);
        $state = $this->createMock(State::class);
        $state->method('getMode')->willReturn($mode);

        return new EnvironmentFactory($loader, $compiledCache, $state, $extensions, $escaper);
    }

    private function markerExtension(): AbstractExtension
    {
        return new class extends AbstractExtension {
            public function getFilters(): array
            {
                return [new TwigFilter('marker', static fn($value): string => (string)$value)];
            }
        };
    }

    public function testRegistersInjectedExtensions(): void
    {
        $environment = $this->factory([$this->markerExtension()])->create();

        $this->assertNotNull($environment->getFilter('marker'));
    }

    public function testRejectsItemsThatAreNotTwigExtensions(): void
    {
        $this->expectException(\UnexpectedValueException::class);

        $this->factory([new \stdClass()])->create();
    }

    public function testMemoizesTheEnvironment(): void
    {
        $factory = $this->factory([$this->markerExtension()]);

        $this->assertSame($factory->create(), $factory->create());
    }

    public function testTakesTheCacheLocationFromTheCompiledTemplateCache(): void
    {
        $directory = sys_get_temp_dir() . '/twig-build-signature';

        $this->assertSame($directory, $this->factory([], $directory)->create()->getCache());
    }

    public function testDisablesCachingWhenTheCacheTypeIsOff(): void
    {
        $this->assertFalse($this->factory([], false)->create()->getCache());
    }

    public function testTurnsAutoReloadOffInProductionMode(): void
    {
        $this->assertFalse($this->factory([])->create()->isAutoReload());
    }

    public function testKeepsAutoReloadOnInDeveloperMode(): void
    {
        $this->assertTrue($this->factory([], null, State::MODE_DEVELOPER)->create()->isAutoReload());
    }

    public function testKeepsAutoReloadOnInDefaultMode(): void
    {
        $this->assertTrue($this->factory([], null, State::MODE_DEFAULT)->create()->isAutoReload());
    }

    public function testConfiguresEscaperRuntimeHtmlEscaperDelegatingToMagentoEscaper(): void
    {
        $escaper = new Escaper();
        $environment = $this->factory(
            [],
            false,
            State::MODE_PRODUCTION,
            $escaper,
            [
                't' => '{{ brand }} | {{ raw_amp }} | {{ xss }} | {{ brand|e }} | {{ brand|escape("html") }}',
            ]
        )->create();

        $escapers = $environment->getRuntime(EscaperRuntime::class)->getEscapers();
        $this->assertArrayHasKey('html', $escapers);
        $this->assertSame('Acme&trade;', $escapers['html']('Acme&trade;', 'UTF-8'));

        $rendered = $environment->render('t', [
            'brand' => 'Acme&trade;',
            'raw_amp' => 'Tom & Jerry',
            'xss' => '<script>alert("x")</script>',
        ]);

        $this->assertSame(
            'Acme&trade; | Tom &amp; Jerry | &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; | Acme&trade; | Acme&trade;',
            $rendered
        );
    }
}
