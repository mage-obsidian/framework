// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { describe, it, expect, vi } from "vitest";
import {
    createFragmentStyleAdopter,
    hashStyleContent,
} from "../../runtime/fragmentStyleAdopter.ts";

describe("createFragmentStyleAdopter", () => {
    it("adopts unique CSS payloads via CSSOM adoptedStyleSheets and deduplicates repeats", () => {
        const replaced = [];
        class FakeStyleSheet {
            replaceSync(text) {
                replaced.push(text);
                this.cssText = text;
            }
        }
        const fakeDoc = {
            adoptedStyleSheets: [],
            defaultView: { CSSStyleSheet: FakeStyleSheet },
        };

        const adopter = createFragmentStyleAdopter(fakeDoc);

        expect(adopter.adoptCss(".nav { display: flex; }")).toBe(true);
        expect(adopter.adoptCss("  .nav { display: flex; }  ")).toBe(false);
        expect(adopter.adoptCss(".nav-sub { gap: 1rem; }")).toBe(true);
        expect(adopter.hasAdopted(".nav { display: flex; }")).toBe(true);
        expect(replaced).toEqual([".nav { display: flex; }", ".nav-sub { gap: 1rem; }"]);
        expect(fakeDoc.adoptedStyleSheets).toHaveLength(2);
    });

    it("deduplicates across adopter instances bound to the same document", () => {
        class FakeStyleSheet {
            replaceSync(text) {
                this.cssText = text;
            }
        }
        const fakeDoc = {
            adoptedStyleSheets: [],
            defaultView: { CSSStyleSheet: FakeStyleSheet },
        };

        const first = createFragmentStyleAdopter(fakeDoc);
        const second = createFragmentStyleAdopter(fakeDoc);

        expect(first.adoptCss(".esi-rule{color:red}")).toBe(true);
        expect(second.adoptCss(".esi-rule{color:red}")).toBe(false);
        expect(fakeDoc.adoptedStyleSheets).toHaveLength(1);
    });

    it("extracts data-mage-obsidian-style carriers from a root and removes template carriers", () => {
        const adopted = [];
        class FakeStyleSheet {
            replaceSync(text) {
                adopted.push(text);
            }
        }
        const fakeDoc = {
            adoptedStyleSheets: [],
            defaultView: { CSSStyleSheet: FakeStyleSheet },
        };
        const removeSpy = vi.fn();
        const removeAttrSpy = vi.fn();
        const root = {
            querySelectorAll: () => [
                {
                    tagName: "TEMPLATE",
                    getAttribute: (name) =>
                        name === "data-mage-obsidian-style" ? ".a{color:red}" : null,
                    remove: removeSpy,
                },
                {
                    tagName: "DIV",
                    getAttribute: (name) =>
                        name === "data-mage-obsidian-style" ? ".b{color:blue}" : null,
                    removeAttribute: removeAttrSpy,
                },
            ],
        };

        const adopter = createFragmentStyleAdopter(fakeDoc);
        expect(adopter.adoptFromRoot(root)).toBe(2);
        expect(adopted).toEqual([".a{color:red}", ".b{color:blue}"]);
        expect(removeSpy).toHaveBeenCalledTimes(1);
        expect(removeAttrSpy).toHaveBeenCalledWith("data-mage-obsidian-style");
    });

    it("produces stable content hashes", () => {
        expect(hashStyleContent(".x{display:grid}")).toBe(hashStyleContent(".x{display:grid}"));
        expect(hashStyleContent(".x{display:grid}")).not.toBe(
            hashStyleContent(".x{display:block}"),
        );
    });
});
