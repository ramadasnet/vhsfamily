/** What a music file really is, read from its bytes: its name and declared type prove nothing. */
export interface AudioFile {
    type: keyof typeof AUDIO_TYPES
    seconds: number
}

/** The accepted kinds, by file extension. */
export const AUDIO_TYPES = {mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", flac: "audio/flac"}

/** Tags and padding aside, this much of an MP3 has to be sound. */
const MP3_SOUND_SHARE = 0.9
const MP3_BITRATES = {
    1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
}
const MP3_RATES = [44100, 48000, 32000]
const text = (bytes: Uint8Array, start: number, length = 4) => String.fromCharCode(...bytes.subarray(start, start + length))

/** Recognises the file and measures how long it plays, or returns null when it isn't a whole, playable file of an accepted kind. */
export function readAudio(bytes: Uint8Array): AudioFile | null {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    try {
        const start = text(bytes, 0)
        const type = start === "RIFF" && text(bytes, 8) === "WAVE" ? "wav" : start === "fLaC" ? "flac" : text(bytes, 4) === "ftyp" ? "m4a" : "mp3"
        const seconds = {wav: wavSeconds, flac: flacSeconds, m4a: m4aSeconds, mp3: mp3Seconds}[type](bytes, view)
        return Number.isFinite(seconds) && seconds > 0 ? {type, seconds} : null
    } catch (error) {
        // Reading past the end: the file is cut off or its sizes are wrong.
        if (error instanceof RangeError) return null
        throw error
    }
}

/** Uncompressed sound: as long as its data. */
function wavSeconds(bytes: Uint8Array, view: DataView): number {
    let perSecond = 0
    for (let at = 12; at + 8 <= bytes.length;) {
        const size = view.getUint32(at + 4, true)
        if (text(bytes, at) === "fmt ") {
            // PCM, floating point, or either of them in the extensible form.
            if (![1, 3, 0xfffe].includes(view.getUint16(at + 8, true))) return 0
            perSecond = view.getUint32(at + 16, true)
        } else if (text(bytes, at) === "data") {
            // Recorders that were interrupted leave the size open.
            return Math.min(size, bytes.length - at - 8) / perSecond
        }
        at += 8 + size + (size % 2)
    }
    return 0
}

/** The first block of a FLAC file says how many samples follow, and how small a frame of them can be: a file with less than that is cut off. */
function flacSeconds(bytes: Uint8Array, view: DataView): number {
    if ((view.getUint8(4) & 0x7f) !== 0) return 0
    const packed = view.getBigUint64(18)
    const samples = Number(packed & 0xfffffffffn)
    let at = 4
    for (let last = false; !last;) {
        last = view.getUint8(at) >= 0x80
        at += 4 + (view.getUint32(at) & 0xffffff)
    }
    const smallest = Math.ceil(samples / view.getUint16(10)) * (view.getUint32(12) >>> 8)
    if ((view.getUint16(at) & 0xfffe) !== 0xfff8 || bytes.length - at < smallest) return 0
    return samples / Number(packed >> 44n)
}

/** One AAC or Apple Lossless track. Copy-protected files (`drms`, `enca`) can't be played, so they are refused. */
function m4aSeconds(bytes: Uint8Array, view: DataView): number {
    const boxes = (start: number, end: number) => {
        const found: {type: string; start: number; end: number}[] = []
        for (let at = start; at + 8 <= end;) {
            const short = view.getUint32(at)
            const head = short === 1 ? 16 : 8
            const size = short === 1 ? Number(view.getBigUint64(at + 8)) : short || end - at
            if (size < head || at + size > end) throw new RangeError("box doesn't fit")
            found.push({type: text(bytes, at + 4), start: at + head, end: at + size})
            at += size
        }
        return found
    }
    const inside = (box: {start: number; end: number} | undefined, type: string) => (box ? boxes(box.start, box.end).find((child) => child.type === type) : undefined)
    const file = boxes(0, bytes.length)
    const movie = file.find((box) => box.type === "moov")
    if (!movie || !file.some((box) => box.type === "mdat")) return 0
    const tracks = boxes(movie.start, movie.end).filter((box) => box.type === "trak").map((track) => {
        const media = inside(track, "mdia")
        const handler = inside(media, "hdlr")
        return {media, handles: handler && text(bytes, handler.start + 8)}
    })
    // A film with sound is not a music file.
    if (tracks.some((track) => track.handles === "vide")) return 0
    for (const {media} of tracks.filter((track) => track.handles === "soun")) {
        const header = inside(media, "mdhd")
        if (!header) return 0
        const samples = inside(inside(inside(media, "minf"), "stbl"), "stsd")
        if (!samples || !["mp4a", "alac"].includes(text(bytes, samples.start + 12))) return 0
        return view.getUint8(header.start) === 1
            ? Number(view.getBigUint64(header.start + 24)) / view.getUint32(header.start + 20)
            : view.getUint32(header.start + 16) / view.getUint32(header.start + 12)
    }
    return 0
}

/** Adds up every MPEG layer III frame: the only way to know the length of one with a variable bitrate, and that it is one. */
function mp3Seconds(bytes: Uint8Array, view: DataView): number {
    let at = 0
    while (text(bytes, at, 3) === "ID3") {
        const size = [6, 7, 8, 9].reduce((sum, offset) => sum * 128 + (view.getUint8(at + offset) & 0x7f), 0)
        at += 10 + size + (view.getUint8(at + 5) & 0x10 ? 10 : 0)
    }
    const start = at
    let sound = 0
    let seconds = 0
    let kind = 0
    const kindOf = (header: number) => (header & 0xfffe0c00) >>> 0
    while (at + 4 <= bytes.length) {
        const header = view.getUint32(at)
        const version = (header >>> 19) & 3
        const bitrate = (header >>> 12) & 15
        const rate = (header >>> 10) & 3
        // Every frame has the same version, layer and sample rate; the rest may change.
        const valid = header >>> 21 === 0x7ff && version !== 1 && ((header >>> 17) & 3) === 1 && bitrate > 0 && bitrate < 15 && rate < 3
            && (!kind || kind === kindOf(header))
        if (!valid) {
            at++
            continue
        }
        const hertz = MP3_RATES[rate]! / (version === 3 ? 1 : version === 2 ? 2 : 4)
        const samples = version === 3 ? 1152 : 576
        const length = Math.floor((samples / 8) * MP3_BITRATES[version === 3 ? 1 : 2][bitrate]! * 1000 / hertz) + ((header >>> 9) & 1)
        // The last frame of a file is often cut off.
        if (at + length > bytes.length) break
        // Padding can look like a frame, but not like two in a row.
        if (!kind && at + length + 4 <= bytes.length && kindOf(view.getUint32(at + length)) !== kindOf(header)) {
            at++
            continue
        }
        kind = kindOf(header)
        sound += length
        seconds += samples / hertz
        at += length
    }
    // Tags at the end (ID3v1, APE with a cover) aren't sound either, but never this much of a real song.
    return sound >= (bytes.length - start) * MP3_SOUND_SHARE ? seconds : 0
}
