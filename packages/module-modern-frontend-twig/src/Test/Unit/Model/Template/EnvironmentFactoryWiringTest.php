<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Template;

use BadMethodCallException;
use DateTime;
use DateTimeInterface;
use DOMDocument;
use DOMElement;
use DOMXPath;
use IntlDateFormatter;
use Magento\Csp\Model\Collector\ConfigCollector;
use Magento\Framework\App\Bootstrap;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\App\DeploymentConfig;
use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\App\RequestInterface;
use Magento\Framework\App\State;
use Magento\Framework\Component\ComponentRegistrar;
use Magento\Framework\Component\ComponentRegistrarInterface;
use Magento\Framework\Config\ScopeInterface as ConfigScopeInterface;
use Magento\Framework\Escaper;
use Magento\Framework\Filesystem;
use Magento\Framework\Filesystem\Directory\ReadFactory;
use Magento\Framework\Filesystem\Directory\WriteFactory;
use Magento\Framework\Filesystem\Driver\File as FileDriver;
use Magento\Framework\Filesystem\DriverPool;
use Magento\Framework\Filter\StripTags;
use Magento\Framework\Locale\LocaleFormatter;
use Magento\Framework\Locale\ResolverInterface as LocaleResolverInterface;
use Magento\Framework\Math\Random;
use Magento\Framework\Module\ModuleListInterface;
use Magento\Framework\Phrase;
use Magento\Framework\Phrase\Renderer\Placeholder;
use Magento\Framework\Stdlib\DateTime\TimezoneInterface;
use Magento\Framework\Translate\InlineInterface;
use Magento\Framework\UrlInterface;
use Magento\Framework\View\Asset\File as AssetFile;
use Magento\Framework\View\Asset\Repository as AssetRepository;
use Magento\Framework\View\Design\Theme\ThemeProviderInterface;
use Magento\Framework\View\Design\ThemeInterface;
use Magento\Framework\View\DesignInterface;
use Magento\Framework\View\FileSystem as ViewFileSystem;
use Magento\Framework\View\Helper\SecureHtmlRender\HtmlRenderer;
use Magento\Framework\View\Helper\SecureHtmlRenderer;
use Magento\Framework\ZendEscaper;
use Magento\Store\Api\Data\StoreInterface;
use Magento\Store\Model\Store;
use Magento\Store\Model\StoreManagerInterface;
use MageObsidian\ModernFrontend\Model\Image\ImageDimensions;
use MageObsidian\ModernFrontend\Model\Image\ImageRenderer;
use MageObsidian\ModernFrontend\Service\Csp\InlineStylePolicy;
use MageObsidian\ModernFrontend\Service\Vue\IslandMarkup;
use MageObsidian\ModernFrontend\ViewModel\Image;
use MageObsidian\ModernFrontend\ViewModel\ViteResolver;
use MageObsidian\ModernFrontendTwig\Model\Cache\BuildSignature;
use MageObsidian\ModernFrontendTwig\Model\Cache\CacheTypeState;
use MageObsidian\ModernFrontendTwig\Model\Cache\CompiledTemplateCache;
use MageObsidian\ModernFrontendTwig\Model\Cache\PackageVersions;
use MageObsidian\ModernFrontendTwig\Model\Template\BridgeFunctions;
use MageObsidian\ModernFrontendTwig\Model\Template\EnvironmentFactory;
use MageObsidian\ModernFrontendTwig\Model\Template\Extension\FormatExtension;
use MageObsidian\ModernFrontendTwig\Model\Template\Extension\MageObsidianExtension;
use MageObsidian\ModernFrontendTwig\Model\Template\FilesystemLoader;
use MageObsidian\ModernFrontendTwig\Model\Template\ScriptTag;
use MageObsidian\ModernFrontendTwig\Model\Template\StyleTag;
use MageObsidian\ModernFrontendTwig\Model\Template\TemplateHierarchy;
use MageObsidian\ModernFrontendTwig\Model\Template\TemplateNamespaces;
use MageObsidian\ModernFrontendTwig\Model\Template\ViewFileInliner;
use MageObsidian\ModernFrontendTwig\TemplateEngine\Twig as TwigEngine;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use ReflectionClass;
use ReflectionProperty;
use Twig\Environment;
use Twig\Error\LoaderError;
use Twig\Extension\ExtensionInterface;

#[Group('wiring')]
class EnvironmentFactoryWiringTest extends TestCase
{
    private string $workspaceRoot;

    protected function setUp(): void
    {
        if (!class_exists(Environment::class)) {
            $this->markTestSkipped('Twig is not installed in this runtime.');
        }

        $scratchBase = $this->resolveScratchBase();
        if (!is_dir($scratchBase)) {
            mkdir($scratchBase, 0o775, true);
        }
        $this->workspaceRoot = $scratchBase . '/twig-wiring-' . bin2hex(random_bytes(6));
        mkdir($this->workspaceRoot, 0o775, true);
    }

    protected function tearDown(): void
    {
        if (isset($this->workspaceRoot) && is_dir($this->workspaceRoot)) {
            $this->removeTree($this->workspaceRoot);
        }
    }

    public function testDiXmlRegistersEngineAndAllEnvironmentFactoryExtensions(): void
    {
        $diPath = dirname(__DIR__, 4) . '/etc/di.xml';
        self::assertFileExists($diPath);

        $dom = new DOMDocument();
        self::assertTrue($dom->load($diPath));
        $xpath = new DOMXPath($dom);

        $engineItems = $xpath->query(
            '//type[@name="Magento\\Framework\\View\\TemplateEngineFactory"]/arguments/argument[@name="engines"]/item[@name="twig"]'
        );
        self::assertNotFalse($engineItems);
        self::assertSame(1, $engineItems->length);
        self::assertSame(TwigEngine::class, trim((string)$engineItems->item(0)?->textContent));

        $extensions = $this->readWiredExtensionsFromDiXml($diPath);
        self::assertSame(
            [
                'mage_obsidian' => MageObsidianExtension::class,
                'format' => FormatExtension::class,
            ],
            $extensions
        );

        foreach ($extensions as $extensionClass) {
            self::assertTrue(class_exists($extensionClass));
            self::assertTrue(is_subclass_of($extensionClass, ExtensionInterface::class));
        }
    }

    public function testRealEnvironmentFactoryCompilesTemplatesOnDiskWithNamespacesHierarchyAndExtensions(): void
    {
        $this->writeTemplate(
            'modules/Acme_Catalog/view/frontend/templates/product/card.twig',
            '<article class="card">{% block badge %}<span>{{ "Base"|upper }}</span>{% endblock %}'
            . '<h2>{{ title }}</h2>'
            . '<a href="{{ url_target|escape_url }}">{{ summary|strip_tags }}</a>'
            . '<p class="count">{{ qty|number }}</p>'
            . '<p class="store">{{ config("general/store_information/name") }}</p>'
            . '<img src="{{ media_url("catalog/product/bag.jpg") }}" alt="{{ __("Item %1", sku) }}">'
            . '{% apply island_list %}{% for tag in tags %}<em>{{ tag }}</em>{% endfor %}{% endapply %}'
            . '{% apply island_if(showPromo) %}<strong>Promo</strong>{% endapply %}'
            . '{{ script("Acme_Catalog::js/card") }}'
            . '{{ inline_style(".card{display:grid}") }}'
            . '</article>'
        );
        $this->writeTemplate(
            'modules/Acme_Catalog/view/frontend/templates/product/price.twig',
            '<span class="price">{{ amount }}</span>'
        );
        mkdir($this->workspaceRoot . '/modules/Custom_Catalog', 0o775, true);

        $this->writeTemplate(
            'themes/frontend/Acme/base/Acme_Catalog/templates/product/card.twig',
            '{% extends "@parent" %}'
            . '{% block badge %}<span>BaseTheme</span>{{ parent() }}{% endblock %}'
        );
        $childCardPath = $this->writeTemplate(
            'themes/frontend/Acme/child/Acme_Catalog/templates/product/card.twig',
            '{% extends "@parent" %}'
            . '{% block badge %}<span>ChildTheme</span>{{ parent() }}{% include "@catalog/product/price.twig" %}{% endblock %}'
        );

        [$factory, $compiledCache, $namespaces] = $this->buildRealEnvironmentGraph([
            'explicitNamespaces' => ['shop-catalog' => 'Acme_Catalog'],
            'mode' => State::MODE_PRODUCTION,
        ]);

        self::assertSame('Acme_Catalog', $namespaces->getAll()['acme-catalog'] ?? null);
        self::assertSame('Acme_Catalog', $namespaces->getAll()['catalog'] ?? null);
        self::assertSame('Acme_Catalog', $namespaces->getAll()['shop-catalog'] ?? null);
        self::assertSame([], $namespaces->getAmbiguous());

        $environment = $factory->create();
        self::assertSame($environment, $factory->create());
        self::assertFalse($environment->isAutoReload());

        $cacheDir = $compiledCache->getDirectory();
        self::assertIsString($cacheDir);
        self::assertDirectoryExists($cacheDir);
        self::assertSame($cacheDir, $environment->getCache());

        $previousRenderer = $this->swapPhraseRenderer(new Placeholder());
        try {
            $renderedByPath = $environment->render($childCardPath, [
                'title' => '<Unsafe & Co>&trade;',
                'url_target' => 'https://acme.test/bag?c=1&v=2',
                'summary' => '<b>Leather</b> <i>Bag</i>',
                'qty' => 1250,
                'sku' => 'BAG-01',
                'tags' => ['new', 'R&D'],
                'showPromo' => false,
                'amount' => '$99.00',
            ]);
        } finally {
            $this->swapPhraseRenderer($previousRenderer);
        }

        self::assertStringContainsString('<span>ChildTheme</span><span>BaseTheme</span><span>BASE</span>', $renderedByPath);
        self::assertStringContainsString('<span class="price">$99.00</span>', $renderedByPath);
        self::assertStringContainsString('<h2>&lt;Unsafe &amp; Co&gt;&trade;</h2>', $renderedByPath);
        self::assertStringContainsString('href="https://acme.test/bag?c=1&amp;v=2"', $renderedByPath);
        self::assertStringNotContainsString('&amp;amp;', $renderedByPath);
        self::assertStringContainsString('>Leather Bag</a>', $renderedByPath);
        $expectedQty = (string)$this->createLocaleFormatter()->formatNumber(1250);
        self::assertStringContainsString('<p class="count">' . $expectedQty . '</p>', $renderedByPath);
        self::assertStringContainsString('<p class="store">Obsidian Demo Store</p>', $renderedByPath);
        self::assertStringContainsString('src="https://acme.test/media/catalog/product/bag.jpg"', $renderedByPath);
        self::assertStringContainsString('alt="Item BAG-01"', $renderedByPath);
        self::assertStringContainsString('<!--[--><em>new</em><em>R&amp;D</em><!--]-->', $renderedByPath);
        self::assertStringContainsString('<!---->', $renderedByPath);
        self::assertStringContainsString(
            '<script type="module" src="https&#x3A;&#x2F;&#x2F;acme.test&#x2F;static&#x2F;Acme_Catalog&#x2F;js&#x2F;card.js" fetchpriority="low"></script>',
            $renderedByPath
        );
        self::assertStringContainsString('<style>.card{display:grid}</style>', $renderedByPath);

        $renderedViaExplicitAlias = $environment->render('@shop-catalog/product/price.twig', [
            'amount' => '$42.00',
        ]);
        self::assertSame('<span class="price">$42.00</span>', $renderedViaExplicitAlias);

        $compiledFiles = $this->findCompiledPhpFiles($cacheDir);
        self::assertNotEmpty($compiledFiles);
    }

    public function testRealEnvironmentFactoryReportsUnregisteredNamespaceWithSuggestions(): void
    {
        $this->writeTemplate(
            'modules/Acme_Catalog/view/frontend/templates/product/price.twig',
            '<span>{{ amount }}</span>'
        );

        [$factory] = $this->buildRealEnvironmentGraph([
            'mode' => State::MODE_DEVELOPER,
        ]);
        $environment = $factory->create();

        self::assertTrue($environment->isAutoReload());
        self::assertTrue($environment->isDebug());
        self::assertTrue($environment->isStrictVariables());

        $this->expectException(LoaderError::class);
        $this->expectExceptionMessage('Twig namespace "@catlog" is not registered. Did you mean');

        $environment->render('@catlog/product/price.twig', ['amount' => '10']);
    }

    public function testLiveMagentoObjectManagerWiresEnvironmentFactoryWhenMagentoRootIsPresent(): void
    {
        $magentoRoot = $this->detectInstalledMagentoRoot();
        if ($magentoRoot === null) {
            [$factory] = $this->buildRealEnvironmentGraph(['mode' => State::MODE_PRODUCTION]);
            $env = $factory->create();
            self::assertNotNull($env->getFunction('render_vue'));
            self::assertNotNull($env->getFunction('config'));
            self::assertNotNull($env->getFilter('escape_url'));
            self::assertNotNull($env->getFilter('strip_tags'));
            return;
        }

        require_once $magentoRoot . '/app/bootstrap.php';
        $bootstrap = Bootstrap::create($magentoRoot, $_SERVER);
        $objectManager = $bootstrap->getObjectManager();

        $factory = $objectManager->get(EnvironmentFactory::class);
        self::assertInstanceOf(EnvironmentFactory::class, $factory);

        $environment = $factory->create();
        self::assertNotNull($environment->getFunction('render_vue'));
        self::assertNotNull($environment->getFunction('script'));
        self::assertNotNull($environment->getFunction('config'));
        self::assertNotNull($environment->getFunction('media_url'));
        self::assertNotNull($environment->getFilter('escape_url'));
        self::assertNotNull($environment->getFilter('island_list'));
        self::assertNotNull($environment->getFilter('strip_tags'));

        $namespaces = $objectManager->get(TemplateNamespaces::class);
        self::assertInstanceOf(TemplateNamespaces::class, $namespaces);
        self::assertNotEmpty($namespaces->getAll());
    }

    private function detectInstalledMagentoRoot(): ?string
    {
        $candidates = array_filter([
            getenv('MAGENTO_ROOT') ?: null,
            dirname(__DIR__, 8),
            '/var/www/html',
        ]);

        foreach ($candidates as $candidate) {
            if (
                is_file($candidate . '/app/bootstrap.php')
                && is_file($candidate . '/app/etc/env.php')
                && is_file($candidate . '/app/etc/config.php')
            ) {
                return $candidate;
            }
        }

        return null;
    }

    private function readWiredExtensionsFromDiXml(string $diPath): array
    {
        $dom = new DOMDocument();
        $dom->load($diPath);
        $xpath = new DOMXPath($dom);
        $nodes = $xpath->query(
            '//type[@name="MageObsidian\\ModernFrontendTwig\\Model\\Template\\EnvironmentFactory"]/arguments/argument[@name="extensions"]/item'
        );

        $extensions = [];
        if ($nodes !== false) {
            foreach ($nodes as $node) {
                if ($node instanceof DOMElement) {
                    $extensions[$node->getAttribute('name')] = trim($node->textContent);
                }
            }
        }

        return $extensions;
    }

    private function buildRealEnvironmentGraph(array $options = []): array
    {
        $modules = [
            'Acme_Catalog' => $this->workspaceRoot . '/modules/Acme_Catalog',
            'Custom_Catalog' => $this->workspaceRoot . '/modules/Custom_Catalog',
        ];
        $themes = [
            'frontend/Acme/base' => $this->workspaceRoot . '/themes/frontend/Acme/base',
            'frontend/Acme/child' => $this->workspaceRoot . '/themes/frontend/Acme/child',
        ];
        foreach (array_merge($modules, $themes) as $dir) {
            if (!is_dir($dir)) {
                mkdir($dir, 0o775, true);
            }
        }

        $registrar = $this->createRegistrar($modules, $themes);
        $moduleList = $this->createModuleList(array_keys($modules));
        $namespaces = new TemplateNamespaces(
            $moduleList,
            $registrar,
            $options['explicitNamespaces'] ?? []
        );

        $baseTheme = $this->createTheme('frontend/Acme/base', null);
        $childTheme = $this->createTheme('frontend/Acme/child', $baseTheme);
        $themeProvider = $this->createThemeProvider([
            'frontend/Acme/base' => $baseTheme,
            'frontend/Acme/child' => $childTheme,
        ]);
        $design = $this->createDesign('frontend', $childTheme);
        $viewFileSystem = $this->createViewFileSystem($modules, $themes, $childTheme);

        $hierarchy = new TemplateHierarchy($design, $registrar, $viewFileSystem, $themeProvider);
        $loader = new FilesystemLoader($viewFileSystem, $namespaces, $hierarchy, $registrar);

        $driverPool = new DriverPool();
        $filesystem = new Filesystem(
            new DirectoryList($this->workspaceRoot),
            new ReadFactory($driverPool),
            new WriteFactory($driverPool)
        );
        $deploymentConfig = $this->createDeploymentConfig(['cache_types' => ['twig_templates' => 1]]);
        $compiledCache = new CompiledTemplateCache(
            $filesystem,
            new BuildSignature(new PackageVersions(), $namespaces),
            new CacheTypeState($deploymentConfig)
        );

        $appState = new State($this->createConfigScope(), $options['mode'] ?? State::MODE_PRODUCTION);
        $escaper = $this->createRealEscaper();
        $extensions = $this->instantiateExtensionsFromDiXml($escaper);

        return [
            new EnvironmentFactory($loader, $compiledCache, $appState, $extensions, $escaper),
            $compiledCache,
            $namespaces,
        ];
    }

    private function instantiateExtensionsFromDiXml(?Escaper $escaper = null): array
    {
        $diPath = dirname(__DIR__, 4) . '/etc/di.xml';
        $configured = $this->readWiredExtensionsFromDiXml($diPath);

        $escaper ??= $this->createRealEscaper();
        $secureRenderer = new SecureHtmlRenderer(new HtmlRenderer($escaper), new Random());
        $inlineStylePolicy = $this->createInlineStylePolicy(false);
        $viteResolver = $this->createViteResolver();
        $assetRepo = $this->createAssetRepository();
        $request = $this->createRequest();

        $available = [
            MageObsidianExtension::class => new MageObsidianExtension(
                new BridgeFunctions(),
                $escaper,
                new IslandMarkup(),
                new ViewFileInliner($assetRepo, new FileDriver()),
                new ScriptTag($viteResolver, $secureRenderer),
                new StyleTag($secureRenderer, $inlineStylePolicy),
                new Image($assetRepo, $request, new ImageRenderer(), $this->createImageDimensions())
            ),
            FormatExtension::class => new FormatExtension(
                $this->createLocaleFormatter(),
                $this->createTimezone(),
                new StripTags($escaper),
                $this->createScopeConfig(['general/store_information/name' => 'Obsidian Demo Store']),
                $this->createUrlBuilder(),
                $this->createStoreManager('https://acme.test/media/')
            ),
        ];

        $instances = [];
        foreach ($configured as $name => $class) {
            self::assertArrayHasKey($class, $available);
            $instances[$name] = $available[$class];
        }

        return $instances;
    }

    private function createRealEscaper(): Escaper
    {
        $escaper = new Escaper();
        (new ReflectionProperty(Escaper::class, 'escaper'))->setValue($escaper, new ZendEscaper());
        (new ReflectionProperty(Escaper::class, 'translateInline'))->setValue(
            $escaper,
            new class implements InlineInterface {
                public function isAllowed($area = null): bool
                {
                    return false;
                }

                public function processResponseBody(&$body, $isJson = false): static
                {
                    return $this;
                }

                public function getAdditionalHtmlAttribute($tagName = null): ?string
                {
                    return null;
                }

                public function isDevAllowed($area = null): bool
                {
                    return false;
                }

                public function getParser(): never
                {
                    throw new BadMethodCallException();
                }
            }
        );

        return $escaper;
    }

    private function createRegistrar(array $modules, array $themes): ComponentRegistrarInterface
    {
        return new class ($modules, $themes) implements ComponentRegistrarInterface {
            public function __construct(
                private readonly array $modules,
                private readonly array $themes
            ) {
            }

            public function getPaths($type): array
            {
                return match ($type) {
                    ComponentRegistrar::MODULE => $this->modules,
                    ComponentRegistrar::THEME => $this->themes,
                    default => [],
                };
            }

            public function getPath($type, $componentName): ?string
            {
                return $this->getPaths($type)[$componentName] ?? null;
            }
        };
    }

    private function createModuleList(array $names): ModuleListInterface
    {
        return new class ($names) implements ModuleListInterface {
            public function __construct(private readonly array $names)
            {
            }

            public function getAll(): array
            {
                $all = [];
                foreach ($this->names as $name) {
                    $all[$name] = ['name' => $name, 'setup_version' => null, 'sequence' => []];
                }
                return $all;
            }

            public function getOne($name): ?array
            {
                return in_array($name, $this->names, true)
                    ? ['name' => $name, 'setup_version' => null, 'sequence' => []]
                    : null;
            }

            public function getNames(): array
            {
                return $this->names;
            }

            public function has($name): bool
            {
                return in_array($name, $this->names, true);
            }
        };
    }

    private function createTheme(string $fullPath, ?ThemeInterface $parent): ThemeInterface
    {
        return new class ($fullPath, $parent) implements ThemeInterface {
            public function __construct(
                private readonly string $fullPath,
                private readonly ?ThemeInterface $parent
            ) {
            }

            public function getArea(): string
            {
                return explode('/', $this->fullPath, 2)[0];
            }

            public function getThemePath(): string
            {
                return explode('/', $this->fullPath, 2)[1] ?? $this->fullPath;
            }

            public function getFullPath(): string
            {
                return $this->fullPath;
            }

            public function getParentTheme(): ?ThemeInterface
            {
                return $this->parent;
            }

            public function getInheritedThemes(): array
            {
                $chain = $this->parent !== null ? $this->parent->getInheritedThemes() : [];
                $chain[] = $this;
                return $chain;
            }

            public function getCode(): string
            {
                return $this->getThemePath();
            }

            public function getType(): int
            {
                return 0;
            }

            public function isPhysical(): bool
            {
                return true;
            }

            public function getId(): int
            {
                return 1;
            }

            public function toArray(): array
            {
                return ['full_path' => $this->fullPath];
            }
        };
    }

    private function createThemeProvider(array $themes): ThemeProviderInterface
    {
        return new class ($themes) implements ThemeProviderInterface {
            public function __construct(private readonly array $themes)
            {
            }

            public function getThemeByFullPath($fullPath): ?ThemeInterface
            {
                return $this->themes[$fullPath] ?? null;
            }

            public function getThemeById($themeId): ?ThemeInterface
            {
                return reset($this->themes) ?: null;
            }

            public function getThemeCustomizations($area, $type = ThemeInterface::TYPE_VIRTUAL): array
            {
                return [];
            }
        };
    }

    private function createDesign(string $area, ThemeInterface $theme): DesignInterface
    {
        return new class ($area, $theme) implements DesignInterface {
            public function __construct(
                private readonly string $area,
                private readonly ThemeInterface $theme
            ) {
            }

            public function setDesignTheme($theme, $area = null): static
            {
                return $this;
            }

            public function getDesignTheme(): ThemeInterface
            {
                return $this->theme;
            }

            public function getThemePath(ThemeInterface $theme): string
            {
                return $theme->getThemePath();
            }

            public function setDefaultDesignTheme(): static
            {
                return $this;
            }

            public function setArea($area): static
            {
                return $this;
            }

            public function getArea(): string
            {
                return $this->area;
            }

            public function getConfigurationDesignTheme($area = null, array $params = []): string
            {
                return $this->theme->getFullPath();
            }

            public function getDesignParams(): array
            {
                return ['area' => $this->area, 'themeModel' => $this->theme];
            }

            public function getLocale(): string
            {
                return 'en_US';
            }
        };
    }

    private function createViewFileSystem(
        array $modules,
        array $themes,
        ThemeInterface $activeTheme
    ): ViewFileSystem {
        return new class ($modules, $themes, $activeTheme) extends ViewFileSystem {
            public function __construct(
                private readonly array $modules,
                private readonly array $themes,
                private readonly ThemeInterface $activeTheme
            ) {
            }

            public function getTemplateFileName($fileId, $params = []): string|bool
            {
                if (!is_string($fileId) || !str_contains($fileId, '::')) {
                    return false;
                }
                [$module, $relative] = explode('::', $fileId, 2);
                $theme = ($params['themeModel'] ?? null) instanceof ThemeInterface
                    ? $params['themeModel']
                    : $this->activeTheme;

                foreach (array_reverse($theme->getInheritedThemes()) as $candidate) {
                    $themeDir = $this->themes[$candidate->getFullPath()] ?? null;
                    if ($themeDir === null) {
                        continue;
                    }
                    $candidatePath = $themeDir . '/' . $module . '/templates/' . $relative;
                    if (is_file($candidatePath)) {
                        return realpath($candidatePath) ?: $candidatePath;
                    }
                }

                $moduleDir = $this->modules[$module] ?? null;
                if ($moduleDir !== null) {
                    foreach (['frontend', 'base'] as $area) {
                        $modulePath = $moduleDir . '/view/' . $area . '/templates/' . $relative;
                        if (is_file($modulePath)) {
                            return realpath($modulePath) ?: $modulePath;
                        }
                    }
                }

                return false;
            }
        };
    }

    private function createDeploymentConfig(array $data): DeploymentConfig
    {
        return new class ($data) extends DeploymentConfig {
            public function __construct(private readonly array $values)
            {
            }

            public function get($key = null, $defaultValue = null): mixed
            {
                if ($key === null || $key === '') {
                    return $this->values;
                }
                $cursor = $this->values;
                foreach (explode('/', (string)$key) as $segment) {
                    if (!is_array($cursor) || !array_key_exists($segment, $cursor)) {
                        return $defaultValue;
                    }
                    $cursor = $cursor[$segment];
                }
                return $cursor;
            }
        };
    }

    private function createConfigScope(): ConfigScopeInterface
    {
        return new class implements ConfigScopeInterface {
            private string $scope = 'frontend';

            public function getCurrentScope(): string
            {
                return $this->scope;
            }

            public function setCurrentScope($scope): string
            {
                $previous = $this->scope;
                $this->scope = (string)$scope;
                return $previous;
            }
        };
    }

    private function createInlineStylePolicy(bool $allowsInline): InlineStylePolicy
    {
        $collector = (new ReflectionClass(ConfigCollector::class))->newInstanceWithoutConstructor();
        $policy = new InlineStylePolicy($collector);
        (new ReflectionProperty(InlineStylePolicy::class, 'allowed'))->setValue($policy, $allowsInline);

        return $policy;
    }

    private function createViteResolver(): ViteResolver
    {
        return new class extends ViteResolver {
            public function __construct()
            {
            }

            public function getViteFileUrl(string $path): string
            {
                $normalized = str_replace('::', '/', $path);
                return 'https://acme.test/static/' . $normalized . '.js';
            }

            public function getIntegrityAttributes(string $path): array
            {
                return [];
            }
        };
    }

    private function createAssetRepository(): AssetRepository
    {
        $root = $this->workspaceRoot;
        return new class ($root) extends AssetRepository {
            public function __construct(private readonly string $root)
            {
            }

            public function createAsset($fileId, array $params = []): AssetFile
            {
                $sourcePath = $this->root . '/assets/' . str_replace('::', '/', (string)$fileId);
                return new class ($sourcePath) extends AssetFile {
                    public function __construct(private readonly string $sourcePath)
                    {
                    }

                    public function getSourceFile(): string
                    {
                        return $this->sourcePath;
                    }
                };
            }
        };
    }

    private function createImageDimensions(): ImageDimensions
    {
        return new class extends ImageDimensions {
            public function __construct()
            {
            }

            public function measure(string $url): ?array
            {
                return null;
            }
        };
    }

    private function createRequest(): RequestInterface
    {
        return new class implements RequestInterface {
            public function getModuleName(): string
            {
                return 'catalog';
            }

            public function setModuleName($name): static
            {
                return $this;
            }

            public function getActionName(): string
            {
                return 'view';
            }

            public function setActionName($name): static
            {
                return $this;
            }

            public function getParam($key, $defaultValue = null): mixed
            {
                return $defaultValue;
            }

            public function setParams(array $params): static
            {
                return $this;
            }

            public function getParams(): array
            {
                return [];
            }

            public function getCookie($name, $default): mixed
            {
                return $default;
            }

            public function isSecure(): bool
            {
                return true;
            }
        };
    }

    private function createLocaleFormatter(): LocaleFormatter
    {
        $resolver = new class implements LocaleResolverInterface {
            public function getDefaultLocalePath(): string
            {
                return 'general/locale/code';
            }

            public function setDefaultLocale($locale): static
            {
                return $this;
            }

            public function getDefaultLocale(): string
            {
                return 'en_US';
            }

            public function setLocale($locale = null): static
            {
                return $this;
            }

            public function getLocale(): string
            {
                return 'en_US';
            }

            public function emulate($scopeId): string
            {
                return 'en_US';
            }

            public function revert(): string
            {
                return 'en_US';
            }
        };

        if (function_exists('numfmt_create')) {
            return new LocaleFormatter($resolver);
        }

        return new class ($resolver) extends LocaleFormatter {
            public function formatNumber($number): string
            {
                return number_format((float)$number);
            }
        };
    }

    private function createTimezone(): TimezoneInterface
    {
        return new class implements TimezoneInterface {
            public function getDefaultTimezonePath(): string
            {
                return 'general/locale/timezone';
            }

            public function getDefaultTimezone(): string
            {
                return 'UTC';
            }

            public function getConfigTimezone($scopeType = null, $scopeCode = null): string
            {
                return 'UTC';
            }

            public function getDateFormat($type = IntlDateFormatter::SHORT): string
            {
                return 'Y-m-d';
            }

            public function getDateFormatWithLongYear(): string
            {
                return 'Y-m-d';
            }

            public function getTimeFormat($type = null): string
            {
                return 'H:i:s';
            }

            public function getDateTimeFormat($type): string
            {
                return 'Y-m-d H:i:s';
            }

            public function date($date = null, $locale = null, $useTimezone = true, $includeTime = true): DateTime
            {
                if ($date instanceof DateTimeInterface) {
                    return DateTime::createFromInterface($date);
                }
                return is_string($date) ? new DateTime($date) : new DateTime('@0');
            }

            public function scopeDate($scope = null, $date = null, $includeTime = false): DateTime
            {
                return $this->date($date);
            }

            public function scopeTimeStamp($scope = null): int
            {
                return 0;
            }

            public function formatDate($date = null, $format = IntlDateFormatter::SHORT, $showTime = false): string
            {
                return $this->date($date)->format('Y-m-d');
            }

            public function convertConfigTimeToUtc($date, $format = 'Y-m-d H:i:s'): string
            {
                return (string)$date;
            }

            public function formatDateTime(
                $date,
                $dateType = IntlDateFormatter::SHORT,
                $timeType = IntlDateFormatter::SHORT,
                $locale = null,
                $timezone = null,
                $pattern = null
            ): string {
                $dt = $date instanceof DateTimeInterface ? DateTime::createFromInterface($date) : new DateTime((string)$date);
                return $dt->format('Y-m-d');
            }

            public function isScopeDateInInterval($scope, $dateFrom = null, $dateTo = null): bool
            {
                return true;
            }
        };
    }

    private function createScopeConfig(array $values): ScopeConfigInterface
    {
        return new class ($values) implements ScopeConfigInterface {
            public function __construct(private readonly array $values)
            {
            }

            public function getValue($path, $scopeType = ScopeConfigInterface::SCOPE_TYPE_DEFAULT, $scopeCode = null): mixed
            {
                return $this->values[(string)$path] ?? null;
            }

            public function isSetFlag($path, $scopeType = ScopeConfigInterface::SCOPE_TYPE_DEFAULT, $scopeCode = null): bool
            {
                return !empty($this->values[(string)$path]);
            }
        };
    }

    private function createUrlBuilder(): UrlInterface
    {
        return new class implements UrlInterface {
            public function getUseSession(): bool
            {
                return false;
            }

            public function getBaseUrl($params = []): string
            {
                return 'https://acme.test/';
            }

            public function getCurrentUrl(): string
            {
                return 'https://acme.test/';
            }

            public function getRouteUrl($routePath = null, $routeParams = null): string
            {
                return 'https://acme.test/' . trim((string)$routePath, '/');
            }

            public function addSessionParam(): static
            {
                return $this;
            }

            public function addQueryParams(array $data): static
            {
                return $this;
            }

            public function setQueryParam($key, $data): static
            {
                return $this;
            }

            public function getUrl($routePath = null, $routeParams = null): string
            {
                $base = 'https://acme.test/' . trim((string)$routePath, '/');
                if (is_array($routeParams) && $routeParams !== []) {
                    return $base . '?' . http_build_query($routeParams);
                }
                return $base;
            }

            public function escape($value): string
            {
                return htmlspecialchars((string)$value, ENT_QUOTES, 'UTF-8');
            }

            public function getDirectUrl($url, $params = []): string
            {
                return (string)$url;
            }

            public function sessionUrlVar($html): string
            {
                return (string)$html;
            }

            public function isOwnOriginUrl(): bool
            {
                return true;
            }

            public function getRedirectUrl($url): string
            {
                return (string)$url;
            }

            public function setScope($params): static
            {
                return $this;
            }
        };
    }

    private function createStoreManager(string $mediaBaseUrl): StoreManagerInterface
    {
        $store = new class ($mediaBaseUrl) extends Store {
            public function __construct(private readonly string $mediaBaseUrl)
            {
            }

            public function getBaseUrl($type = UrlInterface::URL_TYPE_LINK, $secure = null): string
            {
                return $type === UrlInterface::URL_TYPE_MEDIA
                    ? $this->mediaBaseUrl
                    : 'https://acme.test/';
            }
        };

        return new class ($store) implements StoreManagerInterface {
            public function __construct(private readonly StoreInterface $store)
            {
            }

            public function setIsSingleStoreModeAllowed($value): void
            {
            }

            public function hasSingleStore(): bool
            {
                return true;
            }

            public function isSingleStoreMode(): bool
            {
                return true;
            }

            public function getStore($storeId = null): StoreInterface
            {
                return $this->store;
            }

            public function getStores($withDefault = false, $codeKey = false): array
            {
                return [$this->store];
            }

            public function getWebsite($websiteId = null): never
            {
                throw new BadMethodCallException();
            }

            public function getWebsites($withDefault = false, $codeKey = false): array
            {
                return [];
            }

            public function reinitStores(): void
            {
            }

            public function getDefaultStoreView(): StoreInterface
            {
                return $this->store;
            }

            public function getGroup($groupId = null): never
            {
                throw new BadMethodCallException();
            }

            public function getGroups($withDefault = false): array
            {
                return [];
            }

            public function setCurrentStore($store): void
            {
            }
        };
    }

    private function writeTemplate(string $relativePath, string $contents): string
    {
        $path = $this->workspaceRoot . '/' . ltrim($relativePath, '/');
        $dir = dirname($path);
        if (!is_dir($dir)) {
            mkdir($dir, 0o775, true);
        }
        file_put_contents($path, $contents);

        return realpath($path) ?: $path;
    }

    private function findCompiledPhpFiles(string $directory): array
    {
        $found = [];
        foreach (scandir($directory) ?: [] as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            $path = $directory . '/' . $entry;
            if (is_dir($path)) {
                array_push($found, ...$this->findCompiledPhpFiles($path));
            } elseif (str_ends_with($path, '.php')) {
                $found[] = $path;
            }
        }

        return $found;
    }

    private function resolveScratchBase(): string
    {
        $runnerTemp = getenv('RUNNER_TEMP');
        if (is_string($runnerTemp) && $runnerTemp !== '' && is_writable($runnerTemp)) {
            return rtrim($runnerTemp, '/');
        }

        $repoCandidate = dirname(__DIR__, 7);
        if (is_dir($repoCandidate) && is_writable($repoCandidate)) {
            return $repoCandidate . '/.claude-tmp';
        }

        return dirname(__DIR__, 5) . '/.claude-tmp';
    }

    private function removeTree(string $directory): void
    {
        foreach (scandir($directory) ?: [] as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            $path = $directory . '/' . $entry;
            if (is_dir($path) && !is_link($path)) {
                $this->removeTree($path);
            } else {
                @unlink($path);
            }
        }
        @rmdir($directory);
    }

    private function swapPhraseRenderer(?object $renderer): ?object
    {
        $property = new ReflectionProperty(Phrase::class, 'renderer');
        $previous = $property->getValue();
        if ($renderer === null) {
            $property->setValue(null, null);
        } else {
            Phrase::setRenderer($renderer);
        }

        return $previous;
    }
}
