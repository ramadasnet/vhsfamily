/**
 * The contract between the app and the highlights service (`highlights/src`, a Worker of its own that owns the
 * film container, its access to storage and the AI models). The app decides what happens next and keeps the state;
 * the service only does what it is told, for one film at a time.
 */

import type {HighlightMusic} from "../../../shared/types"

/** A photo, or a few seconds of video, as measured by the engine. The media row gives the rest. */
export interface StoredMoment {
    start: number
    duration: number
    focus: [number, number]
    metrics: Record<string, number>
    hash: string
}

/** A moment as the engine reads and writes it. */
export interface EngineMoment extends StoredMoment {
    source: string
    kind: "video" | "photo"
    recorded_at: number | null
    judged?: {keep?: number; junk?: number}
}

export interface CutScene {
    id: string
    mediaId: string
    source: string
    kind: "video" | "photo"
    start: number
    frames: number
    focus: [number, number]
    caption: string
}

/** Everything the renderer needs. A re-edit changes this and renders again. */
export interface CutList {
    /** The music that was asked for; `music` is where it is stored. */
    choice: HighlightMusic | null
    width: number
    height: number
    mood: string
    title: string
    subtitle: string
    card: number
    fade: number
    /** Storage key, filled in when the film is rendered. */
    music: string | null
    scenes: CutScene[]
}

/** Results that a later step of the same run needs. */
export interface HighlightWork {
    /** Media ids of the batch being measured. */
    batch?: string[]
    /** Set when measuring stopped early because of its share of the film's budget. */
    enough?: boolean
    /** Moments worth showing to the judging model, and then what it thought of them. */
    picks?: {source: string; start: number; keep?: number; junk?: number}[]
    judged?: boolean
    /** The rendered film, while its poster is being made. */
    film?: {video: number; bytes: number}
}

/** `gone`: the container or its memory of this operation is lost, so it has to be done again. */
export type EngineStatus =
    | {state: "running"; progress: number}
    | {state: "done"; result: unknown; cpuSeconds: number}
    | {state: "failed"; error: string; cpuSeconds: number}
    | {state: "gone"}

export interface ModelUsage {
    input: number
    output: number
}

export interface HighlightService {
    /** Starts the film's container if needed, and replaces the files it may read. It is destroyed after `seconds`, whatever happens. */
    start(film: string, access: {read: string[]; write: string; size: string; seconds: number}): Promise<void>
    /** Starts an operation. Repeating a call with the same id is harmless. */
    run(film: string, id: string, body: Record<string, unknown>): Promise<void>
    status(film: string, id: string): Promise<EngineStatus>
    /** Destroys the container; harmless when there is none. */
    stop(film: string): Promise<void>
    /** Asks a model for a title and subtitle, or for one caption per still. Null when its answer can't be used. */
    words(request: {model: string; stills: string[]; want: "title" | "captions"; facts: Record<string, unknown>; language: string}): Promise<{usage: ModelUsage; title?: string; subtitle?: string; captions?: string[]} | null>
    /** Asks a model how much each still is worth keeping; null for the ones it didn't answer. */
    judge(request: {model: string; stills: string[]}): Promise<{usage: ModelUsage; verdicts: ({keep: number; junk: number} | null)[]}>
}

/** Name of the queue that carries them. */
export const HIGHLIGHT_QUEUE = "vhsfamily-highlights"

/** Wakes a film up for its next step. Only the message with the film's current `tick` counts. */
export interface HighlightMessage {
    jobId: string
    familyId: string
    tick: number
    /** The run that sent this message, so an overtaken message only cleans up its own run. */
    run?: number
}
