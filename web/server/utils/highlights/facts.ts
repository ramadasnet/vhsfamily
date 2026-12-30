import {eq, sql} from "drizzle-orm"
import {albums, videos, type HighlightJob} from "../../db/schema"
import {defaultLocale} from "../../../shared/i18n"
import type {CutList} from "./engine"

/** "July 2024", or "2019 – 2024" when the film spans several months. */
export function plainSubtitle(items: {recordedAt: Date | null}[], locale: string | null): string {
    const times = items.flatMap((item) => (item.recordedAt ? [item.recordedAt.getTime()] : []))
    if (!times.length) return ""
    const first = new Date(Math.min(...times))
    const last = new Date(Math.max(...times))
    const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale ?? defaultLocale, {...options, timeZone: "UTC"}).formatRange(first, last)
    const sameYear = first.getUTCFullYear() === last.getUTCFullYear()
    return format(sameYear ? {month: "long", year: "numeric"} : {year: "numeric"})
}

/** What a model may know besides the stills: the album's name, and when and where its scenes were recorded. */
export async function filmFacts(job: Pick<HighlightJob, "albumId" | "locale">, cut: CutList) {
    const locale = job.locale ?? defaultLocale
    const [[album], media] = await Promise.all([
        db.select({name: albums.name}).from(albums).where(eq(albums.id, job.albumId!)).limit(1),
        db.select({recordedAt: videos.recordedAt, place: videos.locationName}).from(videos)
            .where(sql`${videos.id} in (select value from json_each(${JSON.stringify(cut.scenes.map((scene) => scene.mediaId))}))`)
    ])
    const places = [...new Set(media.flatMap((item) => item.place ?? []))].slice(0, 5)
    return {
        facts: {album: album?.name, recorded: plainSubtitle(media, "en") || undefined, places: places.length ? places : undefined},
        language: new Intl.DisplayNames("en", {type: "language"}).of(locale) ?? "English"
    }
}
