import type {Locale} from "../i18n"

export const legalOperator = {
    companyName: "Ramadas.net",
    cnpj: "",
    address: "Alameda do Ingá 789 / 1101, Nova Lima, CEP 34000-000",
    contactEmail: "info@vhsfamily.com"
}

export type LegalDocumentId = "terms" | "privacy"

export interface LegalDocument {
    intro: string
    sections: {title: string; paragraphs: string[]}[]
}

export type LegalDocuments = Record<LegalDocumentId, LegalDocument>

export const legalLoaders: Record<Locale, () => Promise<LegalDocuments>> = {
    en: () => import("./en").then(m => m.default),
    "pt-BR": () => import("./pt-BR").then(m => m.default)
}
