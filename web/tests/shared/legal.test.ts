import {expect, test} from "bun:test"
import {locales, messageLoaders} from "../../shared/i18n"
import {legalLoaders} from "../../shared/legal"

test("loads both legal documents and their navigation labels in every supported language", async () => {
    const headings = {
        en: {terms: "Terms of Service", privacy: "Privacy Policy"},
        "pt-BR": {terms: "Termos de Uso", privacy: "Política de Privacidade"}
    }
    for (const locale of locales) {
        const [documents, messages] = await Promise.all([legalLoaders[locale](), messageLoaders[locale]()])
        expect(messages.legal.terms).toBe(headings[locale].terms)
        expect(messages.legal.privacy).toBe(headings[locale].privacy)
        expect(documents.terms.sections.flatMap(section => section.paragraphs).join(" ")).toContain("Creem")
        expect(documents.privacy.intro).toContain("LGPD")
        expect(documents.privacy.sections.flatMap(section => section.paragraphs).join(" ")).toContain("ANPD")
    }
})
