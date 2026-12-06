import type {Locale} from "../i18n"

export const legalOperator = {
    companyName: "",
    cnpj: "",
    address: "",
    contactEmail: ""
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
