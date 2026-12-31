import type {MessageKey} from "~~/shared/i18n"
import type {HighlightDTO} from "~~/shared/types"

export const isMakingHighlight = ({state}: HighlightDTO) => state === "queued" || state === "looking" || state === "choosing" || state === "rendering"

/** The machine-readable reason an API request about films or music was refused. */
export const problemCode = (error: unknown) => (error as {data?: {data?: {code?: string}}} | null)?.data?.data?.code

/** Explains in the visitor's language why a request failed. The server's own text is never shown. */
export function useHighlightProblem() {
    const {t} = useI18n()
    return (error: unknown) => {
        const key = `highlights.problems.${problemCode(error)}` as MessageKey
        const text = t(key)
        return text === key ? t("highlights.problems.unknown") : text
    }
}
