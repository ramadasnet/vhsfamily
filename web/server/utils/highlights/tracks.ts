import type {HighlightMood} from "~~/shared/types"

interface Track {
    /** Also the file name in `highlights/music/`. Films keep it: a different recording needs a different id. */
    id: string
    title: string
    artist: string
    mood: HighlightMood
    seconds: number
    /** The page the file and its licence come from, and a public copy of that page. */
    source: string
    proof: string
}

/**
 * The app's own music, all CC0 1.0 (no rights reserved, no credit needed). To remove a track, delete its line and its
 * file; to add one, see "Music" in highlights/README.md. A film whose track is gone is rendered without music.
 */
export const HIGHLIGHT_TRACKS: Track[] = [
    {
        id: "go-to-the-picnic", title: "Go to the Picnic", artist: "Loyalty Freak Music", mood: "warm", seconds: 187,
        source: "https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_01_Go_to_the_Picnic",
        proof: "https://web.archive.org/web/20261202064746/https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_01_Go_to_the_Picnic/"
    },
    {
        id: "friends-2018", title: "Friends, 2018", artist: "Komiku", mood: "warm", seconds: 64,
        source: "https://freemusicarchive.org/music/Komiku/Tale_on_the_Late/Komiku_-_Tale_on_the_Late_-_04_Friends_2018",
        proof: "https://web.archive.org/web/20261121183757/https://freemusicarchive.org/music/Komiku/Tale_on_the_Late/Komiku_-_Tale_on_the_Late_-_04_Friends_2018"
    },
    {
        id: "yippee", title: "Yippee!", artist: "Loyalty Freak Music", mood: "upbeat", seconds: 130,
        source: "https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_08_Yippee_",
        proof: "https://web.archive.org/web/20261026194748/https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_08_Yippee_/"
    },
    {
        id: "ice-cream-with-you", title: "Ice Cream with You", artist: "Loyalty Freak Music", mood: "upbeat", seconds: 167,
        source: "https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_05_Ice_Cream_with_you",
        proof: "https://web.archive.org/web/20261026194854/https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_05_Ice_Cream_with_you/"
    },
    {
        id: "still-life", title: "Still Life", artist: "HoliznaCC0", mood: "nostalgic", seconds: 135,
        source: "https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/still-life-lofi-chill-nostalgic",
        proof: "https://web.archive.org/web/20261130232501/https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/still-life-lofi-chill-nostalgic/"
    },
    {
        id: "before-everything", title: "Before Everything", artist: "HoliznaCC0", mood: "nostalgic", seconds: 171,
        source: "https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/before-everything-lofi-nostalgic-mp3",
        proof: "https://web.archive.org/web/20260923150221/https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/before-everything-lofi-nostalgic-mp3/"
    },
    {
        id: "remember-the-time", title: "Remember the Time We Use to Play", artist: "Komiku", mood: "nostalgic", seconds: 96,
        source: "https://freemusicarchive.org/music/Komiku/Tale_on_the_Late/Komiku_-_Tale_on_the_Late_-_02_Remember_the_time_we_use_to_play",
        proof: "https://web.archive.org/web/20261019233956/https://freemusicarchive.org/music/Komiku/Tale_on_the_Late/Komiku_-_Tale_on_the_Late_-_02_Remember_the_time_we_use_to_play/"
    },
    {
        id: "drifting-piano", title: "Drifting Piano", artist: "HoliznaCC0", mood: "calm", seconds: 111,
        source: "https://freemusicarchive.org/music/holiznacc0/background-music/drifting-piano",
        proof: "https://web.archive.org/web/20261215104458/https://freemusicarchive.org/music/holiznacc0/background-music/drifting-piano/"
    },
    {
        id: "ocean-breeze", title: "Ocean Breeze", artist: "HoliznaCC0", mood: "calm", seconds: 198,
        source: "https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/ocean-breeze-lofi-ukulele-peaceful-mp3",
        proof: "https://web.archive.org/web/20261013164422/https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/ocean-breeze-lofi-ukulele-peaceful-mp3/"
    },
    {
        id: "spring-on-the-horizon", title: "Spring on the Horizon", artist: "HoliznaCC0", mood: "calm", seconds: 92,
        source: "https://freemusicarchive.org/music/holiznacc0/background-music/spring-on-the-horizon",
        proof: "https://web.archive.org/web/20261010044722/https://freemusicarchive.org/music/holiznacc0/background-music/spring-on-the-horizon/"
    }
]
