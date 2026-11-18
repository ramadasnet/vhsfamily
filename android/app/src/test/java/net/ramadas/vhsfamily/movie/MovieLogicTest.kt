package net.ramadas.vhsfamily.movie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Random
import kotlin.math.abs

class MovieLogicTest {
    private fun moment(score: Float = 0.5f, video: Boolean = false, duration: Double = if (video) 5.0 else 0.0, date: Long? = null, start: Double = 0.0) =
        MovieMoment(File("image.jpg"), if (video) File("video.mp4") else null, start, duration, date, null, null, false, 0.5f, 0.5f, score, emptyList())

    @Test
    fun windowsPickTheBestNonOverlappingStretches() {
        val samples = (0 until 30).map { Sample(it.toDouble(), if (it in 12..16) 1f else 0.1f) }
        val windows = selectWindows(samples, duration = 30.0, target = 30.0)
        assertEquals(12.0, windows.first().first, 0.0)
        assertTrue(windows.size <= 8)
        for (a in windows) for (b in windows) if (a !== b) assertTrue(abs(a.first - b.first) >= 5)
    }

    @Test
    fun windowCountFollowsTargetAndShortClipsStartAtZero() {
        val samples = (0 until 60).map { Sample(it.toDouble(), (it % 7).toFloat()) }
        assertEquals(1, selectWindows(samples, duration = 60.0, target = 4.0).size)
        val short = selectWindows(listOf(Sample(0.0, 0.2f), Sample(1.0, 0.9f), Sample(2.0, 0.4f)), duration = 3.0, target = 90.0)
        assertEquals(listOf(0.0), short.map { it.first })
    }

    @Test
    fun nearDuplicatesKeepTheHigherScore() {
        val best = moment(score = 0.9f)
        val similar = moment(score = 0.5f)
        val different = moment(score = 0.3f)
        val selected = selectMoments(listOf(similar to 0b1011L, best to 0b0011L, different to -1L), MovieMood.Warm, target = 90.0)
        assertEquals(setOf(best, different), selected.toSet())
    }

    @Test
    fun paceCapsTheCountAndOneVideoIsGuaranteed() {
        val hashes = Random(42)
        val photos = (0 until 20).map { moment(score = 1f - it / 100f, date = it.toLong()) to hashes.nextLong() }
        assertEquals(12, selectMoments(photos, MovieMood.Upbeat, 30.0).size)
        assertEquals(6, selectMoments(photos, MovieMood.Calm, 30.0).size)
        assertEquals(8, selectMoments(photos, MovieMood.Warm, 30.0).size)
        val video = moment(score = 0.01f, video = true, date = 100)
        val selected = selectMoments(photos + (video to null), MovieMood.Calm, 30.0)
        assertEquals(6, selected.size)
        assertTrue(video in selected)
    }

    @Test
    fun momentsPlayChronologically() {
        val late = moment(score = 0.9f, date = 300)
        val undated = moment(score = 0.8f)
        val second = moment(score = 0.7f, video = true, date = 100, start = 10.0)
        val first = moment(score = 0.6f, video = true, date = 100, start = 0.0)
        assertEquals(listOf(undated, first, second, late), selectMoments(listOf(late to null, undated to null, second to null, first to null), MovieMood.Warm, 90.0))
    }

    @Test
    fun budgetSplitsPhotosAndVideos() {
        val mixed = listOf(moment(), moment(video = true), moment())
        assertEquals(listOf(10.5, 5.0, 10.5), sceneDurations(mixed, MovieMood.Warm, target = 30.0, overlap = 0.0))
        val videoHeavy = List(6) { moment(video = true) } + moment()
        val durations = sceneDurations(videoHeavy, MovieMood.Warm, target = 30.0, overlap = 0.0)
        assertEquals(26.0, durations.sum(), 1e-9)
        assertEquals(26.0 * 0.7 / 6, durations.first(), 1e-9)
    }

    @Test
    fun videoOnlySelectionsMakeAShorterFilm() {
        assertEquals(listOf(5.0), sceneDurations(listOf(moment(video = true)), MovieMood.Warm, target = 30.0, overlap = 0.0))
        assertEquals(5.0, sceneDurations(listOf(moment(video = true)), MovieMood.Warm, target = 30.0, overlap = 0.7).single(), 1e-9)
        val upbeat = sceneDurations(listOf(moment(video = true, duration = 2.0)), MovieMood.Upbeat, target = 30.0, overlap = 0.0)
        assertEquals(listOf(2.0), upbeat)
        assertEquals(0.4, fadeDuration(listOf(moment(video = true)), MovieMood.Upbeat), 1e-9)
        assertEquals(2.0 / 3, fadeDuration(listOf(moment(video = true, duration = 2.0)), MovieMood.Calm), 1e-9)
    }

    @Test
    fun storyValidationNeedsEveryIndexOnceAndATitle() {
        val moments = listOf(moment(score = 0.1f), moment(score = 0.2f))
        val story = validateStory(GeneratedStory("Summer", listOf(GeneratedStory.Chapter(1, "B"), GeneratedStory.Chapter(0, "A"))), moments)
        assertNotNull(story)
        assertEquals(listOf(moments[1], moments[0]), story!!.moments)
        assertEquals(listOf("B", "A"), story.captions)
        assertNull(validateStory(GeneratedStory("Summer", listOf(GeneratedStory.Chapter(0, "A"), GeneratedStory.Chapter(0, "A"))), moments))
        assertNull(validateStory(GeneratedStory("Summer", listOf(GeneratedStory.Chapter(0, "A"), GeneratedStory.Chapter(5, "B"))), moments))
        assertNull(validateStory(GeneratedStory(" ", listOf(GeneratedStory.Chapter(0, "A"), GeneratedStory.Chapter(1, "B"))), moments))
        val long = validateStory(GeneratedStory("T".repeat(200), listOf(GeneratedStory.Chapter(0, "C".repeat(90)), GeneratedStory.Chapter(1, ""))), moments)!!
        assertEquals(120, long.title.length)
        assertEquals(60, long.captions[0].length)
    }

    @Test
    fun parsesJsonInsideProse() {
        val parsed = parseGeneratedStory("Sure!\n```json\n{\"title\": \"Lisbon days\", \"chapters\": [{\"index\": 0, \"caption\": \"Sun\"}]}\n```")
        assertEquals("Lisbon days", parsed?.title)
        assertEquals(0, parsed?.chapters?.single()?.index)
        assertNull(parseGeneratedStory("no json here"))
    }

    @Test
    fun fallbackTitlePrefersSuggestedNameThenPlace() {
        assertEquals("Trip", fallbackTitle("Trip", "Lisbon", "May 2026"))
        assertEquals("Lisbon · May 2026", fallbackTitle("", "Lisbon", "May 2026"))
        assertEquals("May 2026", fallbackTitle(null, null, "May 2026"))
    }
}
