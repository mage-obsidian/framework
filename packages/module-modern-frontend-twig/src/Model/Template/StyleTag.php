<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Model\Template;

use Magento\Framework\App\Request\Http;
use Magento\Framework\App\RequestInterface;
use Magento\Framework\View\Helper\SecureHtmlRenderer;
use MageObsidian\ModernFrontend\Service\Csp\InlineStylePolicy;

/**
 * Emits an inline <style> through SecureHtmlRenderer.
 *
 * A hand-written <style> is invisible to the platform, so nothing whitelists it
 * and an enforcing policy drops the rules on the floor. Going through the
 * renderer registers the fragment's hash in the response's own policy, which is
 * how Magento admits a stylesheet it cannot move to a file — generated container
 * queries, per-page critical CSS, the cloak rule that has to apply before any
 * sheet arrives.
 */
class StyleTag
{
    public const string DATA_STYLE_ATTRIBUTE = 'data-mage-obsidian-style';

    private const string ESI_ACTION = 'page_cache_block_esi';

    private const string ESI_PATH = 'page_cache/block/esi';

    private const string ADOPT = '(function(d,c,a){var S=window.CSSStyleSheet;try{if(typeof S==="function"&&"adoptedStyleSheets" in d){var s=new S();s.replaceSync(c);d.adoptedStyleSheets=Array.prototype.slice.call(d.adoptedStyleSheets).concat([s]);return;}}catch(e){}var t=d.createElement("style");for(var k in a){t.setAttribute(k,a[k]);}t.appendChild(d.createTextNode(c));(d.head||d.documentElement).appendChild(t);})(document,%s,%s);';

    private const string ADOPT_PENDING = '(function(d){var S=window.CSSStyleSheet;if(typeof S!=="function"||!("adoptedStyleSheets" in d)){return;}var n=d.querySelectorAll("template[data-mage-obsidian-style]");if(!n.length){return;}var l=Array.prototype.slice.call(d.adoptedStyleSheets),k={};for(var i=0;i<n.length;i++){var c=n[i].getAttribute("data-mage-obsidian-style");if(c&&c.trim()&&!k[c]){try{var s=new S();s.replaceSync(c);l.push(s);k[c]=1;}catch(e){continue;}}n[i].parentNode.removeChild(n[i]);}d.adoptedStyleSheets=l;})(document);';

    private int $esiDepth = 0;

    /**
     * @param SecureHtmlRenderer $secureRenderer
     */
    public function __construct(
        private readonly SecureHtmlRenderer $secureRenderer,
        private readonly InlineStylePolicy $inlineStylePolicy,
        private readonly ?RequestInterface $request = null
    ) {
    }

    public function enterEsi(): void
    {
        $this->esiDepth++;
    }

    public function leaveEsi(): void
    {
        if ($this->esiDepth > 0) {
            $this->esiDepth--;
        }
    }

    public function withEsiContext(callable $callback): mixed
    {
        $this->enterEsi();
        try {
            return $callback();
        } finally {
            $this->leaveEsi();
        }
    }

    /**
     * Render a whitelisted stylesheet built from selector => declarations.
     *
     * Per-element values — a swatch's own colour, a transition name per card, a
     * bar's computed width — cannot live in a style attribute under an enforcing
     * policy: a nonce does not apply to one and a hash would need one entry per
     * distinct value. Collected into a single element they are hashed like any
     * other stylesheet.
     *
     * @param array<string, string> $rules
     * @param array<string, string> $attributes
     *
     * @return string
     */
    public function rules(array $rules, array $attributes = [], bool $esi = false): string
    {
        $css = '';
        foreach ($rules as $selector => $declarations) {
            $declarations = trim((string)$declarations, " \t\n;");
            if (trim((string)$selector) === '' || $declarations === '') {
                continue;
            }
            $css .= sprintf('%s{%s}', $selector, $declarations);
        }

        return $this->inline($css, $attributes, $esi);
    }

    /**
     * Render a whitelisted inline stylesheet.
     *
     * @param string $css
     * @param array<string, string> $attributes
     *
     * @return string
     */
    public function inline(string $css, array $attributes = [], bool $esi = false): string
    {
        if (trim($css) === '') {
            return '';
        }

        if ($this->isEsi($esi)) {
            return $this->renderEsiDataCarrier($css, $attributes);
        }

        if ($this->inlineStylePolicy->allowsInlineStyles()) {
            return $this->secureRenderer->renderTag('script', [], $this->adoption($css, $attributes), false);
        }

        return $this->secureRenderer->renderTag('style', $attributes, $css, false);
    }

    public function adoptPending(): string
    {
        return $this->secureRenderer->renderTag('script', [], self::ADOPT_PENDING, false);
    }

    private function isEsi(bool $explicit): bool
    {
        if ($explicit || $this->esiDepth > 0) {
            return true;
        }

        if (!($this->request instanceof Http)) {
            return false;
        }

        if (strtolower((string)$this->request->getFullActionName()) === self::ESI_ACTION) {
            return true;
        }

        return str_contains(strtolower((string)$this->request->getPathInfo()), self::ESI_PATH);
    }

    private function renderEsiDataCarrier(string $css, array $attributes): string
    {
        $rendered = '';
        foreach ($attributes as $name => $value) {
            $attrName = trim((string)$name);
            if (
                $attrName === ''
                || strtolower($attrName) === self::DATA_STYLE_ATTRIBUTE
                || str_starts_with(strtolower($attrName), 'on')
                || preg_match('/^[A-Za-z_:][A-Za-z0-9_.:-]*$/', $attrName) !== 1
            ) {
                continue;
            }
            $rendered .= ' ' . $attrName . '="'
                . htmlspecialchars((string)$value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')
                . '"';
        }

        $encodedCss = htmlspecialchars($css, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');

        return sprintf('<template %s="%s"%s></template>', self::DATA_STYLE_ATTRIBUTE, $encodedCss, $rendered);
    }

    private function adoption(string $css, array $attributes): string
    {
        $flags = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR;

        return sprintf(self::ADOPT, json_encode($css, $flags), json_encode((object)$attributes, $flags));
    }
}
