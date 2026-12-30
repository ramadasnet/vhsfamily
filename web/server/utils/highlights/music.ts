import type {HighlightMusic} from "~~/shared/types"

/**
 * The storage key of a film's music, or null when that track doesn't exist or isn't this family's.
 * Nothing can be chosen yet: the app's own tracks and the family's uploads plug in here, and everything
 * else (the request, the film's row, the container's access and the mix) already handles them.
 */
export async function highlightMusicKey(_music: HighlightMusic, _familyId: string): Promise<string | null> {
    return null
}
