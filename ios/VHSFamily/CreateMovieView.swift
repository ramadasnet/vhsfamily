import SwiftUI
import Photos
import AVKit
import Observation
import OSLog

struct CreateMovieView: View {
    let album: AlbumDTO
    let media: [VideoDTO]
    let onSaved: () -> Void
    @Environment(Session.self) private var session
    @Environment(UploadQueue.self) private var uploads
    @Environment(MovieCreation.self) private var job
    @Environment(\.scenePhase) private var scenePhase
    @State private var availability = AlbumMediaAvailability(onDevice: [], missing: [])
    @State private var checkingMedia = true
    @State private var downloadTask: Task<Void, Never>?
    @State private var downloadedCount = 0
    @State private var downloadTotal = 0
    @State private var downloadProgress = 0.0
    @State private var downloadError: String?
    @State private var mood = MovieMood.warm
    @State private var length = 30
    @State private var cloud: CloudHighlights
    @State private var inCloud = false

    init(album: AlbumDTO, media: [VideoDTO], onSaved: @escaping () -> Void = {}) {
        self.album = album
        self.media = media
        self.onSaved = onSaved
        _cloud = State(initialValue: CloudHighlights(albumID: album.id, api: Session.shared.api))
    }

    var body: some View {
        ZStack {
            CinemaBackground()
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Label("THE DIRECTOR'S CUT", systemImage: "sparkles")
                        .font(.system(.caption2, design: .monospaced).bold()).tracking(2).foregroundStyle(Color.tape)
                    if cloud.offered {
                        Picker("Where to make the film", selection: $inCloud) {
                            Text("On this device").tag(false)
                            Text("In the cloud").tag(true)
                        }.pickerStyle(.segmented)
                    }
                    if cloud.offered && inCloud {
                        CloudHighlightsView(album: album, media: media, model: cloud, mood: $mood, length: $length, onSaved: onSaved)
                    } else {
                        if let stage = job.stage, job.albumID == album.id {
                            progressView(stage)
                        } else if let movie = job.movie, job.albumID == album.id {
                            resultView(movie)
                        } else {
                            setupView
                        }
                        if let error = downloadError ?? (job.albumID == album.id ? job.error : nil) { ErrorBanner(message: error) }
                    }
                }.padding(22)
            }
        }
        .navigationTitle("Create highlights")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: media.map(\.id)) {
            await refreshAvailability()
        }
        .task { await cloud.watch() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, !cloud.missing { Task { await cloud.refresh() } }
        }
        .onChange(of: cloud.loaded) {
            // A film made in the cloud is what someone comes back for. Otherwise making it on the device stays the default.
            inCloud = !cloud.films.isEmpty && !(job.albumID == album.id && (job.stage != nil || job.movie != nil))
        }
        .onChange(of: inCloud) { job.player?.pause() }
        .onDisappear {
            job.player?.pause()
            downloadTask?.cancel()
            downloadTask = nil
        }
    }

    /// Another album whose film is still being made or saved, which blocks starting this one.
    private var busyAlbum: String? {
        job.albumID != album.id && (job.stage != nil || job.saving) ? job.albumName : nil
    }

    private func refreshAvailability() async {
        checkingMedia = true
        let current = await AlbumMediaStore.shared.resolve(media)
        guard !Task.isCancelled else { return }
        availability = current
        checkingMedia = false
    }

    private func startDownload() {
        guard downloadTask == nil, !availability.missing.isEmpty else { return }
        let items = availability.missing
        downloadError = nil
        downloadedCount = 0
        downloadTotal = items.count
        downloadProgress = 0
        downloadTask = Task {
            do {
                try await AlbumMediaStore.shared.downloadMissing(items, api: session.api) { completed, total, fraction in
                    downloadedCount = completed
                    downloadTotal = total
                    downloadProgress = fraction
                }
            } catch {
                if !Task.isCancelled { downloadError = MovieCreation.message(for: error, fallback: String(localized: "Could not download all of this album's media. Check your connection and free space, then try again.")) }
            }
            downloadTask = nil
            // Its own task, because a cancelled download still needs the new counts.
            Task { await refreshAvailability() }
        }
    }

    private var setupView: some View {
        VStack(alignment: .leading, spacing: 22) {
            TapeArtwork(large: true).frame(height: 200).clipShape(.rect(cornerRadius: 24))
            Text(album.name).font(.system(.largeTitle, design: .serif).bold())
            Text("Made on your iPhone from this album's photos and videos. Uses media already on this device by default.")
                .foregroundStyle(.secondary)
            mediaAvailabilityCard
            MovieStylePicker(mood: $mood, length: $length)
            Text("Short selections may make a shorter film. Original video audio stays with your memories.")
                .font(.caption).foregroundStyle(.secondary)
            Button("Make my movie", systemImage: "wand.and.stars") {
                downloadError = nil
                job.create(albumID: album.id, albumName: album.name, sources: availability.sources, mood: mood, length: length)
            }
            .buttonStyle(.glassProminent)
            .disabled(availability.onDeviceCount == 0 || downloadTask != nil || checkingMedia || busyAlbum != nil)
            if let busyAlbum {
                Text("A highlights video for \(busyAlbum) is in progress. You can make this one when it finishes.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var mediaAvailabilityCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            if checkingMedia {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Checking media on this device…").foregroundStyle(.secondary)
                }
            } else if downloadTask != nil {
                HStack {
                    Text("Downloading \(downloadedCount) of \(downloadTotal)…").font(.subheadline.weight(.semibold))
                    Spacer()
                    Text(downloadProgress, format: .percent.precision(.fractionLength(0)))
                        .font(.system(.caption, design: .monospaced))
                        .foregroundStyle(Color.tape)
                }
                ProgressView(value: downloadProgress).tint(Color.brand)
                Button("Cancel", systemImage: "xmark") {
                    downloadTask?.cancel()
                }.buttonStyle(.glass)
            } else if availability.totalCount == 0 {
                Text("Add photos or videos to this album first to create a highlights video.")
                    .foregroundStyle(.secondary)
            } else if availability.missingCount == 0 {
                Label("All \(availability.onDeviceCount) items ready on this device", systemImage: "checkmark.circle")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.tape)
            } else if availability.onDeviceCount == 0 {
                Text("0 of \(availability.totalCount) items on this device").font(.subheadline.weight(.semibold))
                Text("Download this album's media to your device first to create a highlights video.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Button {
                    startDownload()
                } label: {
                    Label("Download \(availability.missingCount) missing items", systemImage: "icloud.and.arrow.down")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }.buttonStyle(.glassProminent)
            } else {
                Text("\(availability.onDeviceCount) of \(availability.totalCount) items on this device")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.tape)
                Text("By default, your highlights video uses only the media already on this device. Download the missing items to include everything.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Button {
                    startDownload()
                } label: {
                    Label("Download \(availability.missingCount) missing items", systemImage: "icloud.and.arrow.down")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }.buttonStyle(.glass)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassEffect(in: .rect(cornerRadius: 20))
    }

    private func progressView(_ label: String) -> some View {
        VStack(alignment: .leading, spacing: 28) {
            TapeArtwork(large: true).frame(height: 240).clipShape(.rect(cornerRadius: 24))
            Text(label).font(.system(.largeTitle, design: .serif).bold())
            Text("A family classic, in the making.").foregroundStyle(Color.tape)
            ProgressView(value: job.progress).tint(Color.brand)
            Text(job.progress, format: .percent.precision(.fractionLength(0))).font(.system(.caption, design: .monospaced))
            Text("Keep the app open. Your originals never leave your phone during creation.").font(.callout).foregroundStyle(.secondary)
            Button("Cancel", systemImage: "xmark") { job.cancel() }.buttonStyle(.glass)
        }.padding(22).glassEffect(in: .rect(cornerRadius: 26))
    }

    private func resultView(_ movie: URL) -> some View {
        @Bindable var job = job
        return VStack(alignment: .leading, spacing: 22) {
            VideoPlayer(player: job.player).frame(height: 270).clipShape(.rect(cornerRadius: 22))
            Text("Your family premiere.").font(.system(.largeTitle, design: .serif).bold())
            TextField("Movie title", text: $job.title).textFieldStyle(.roundedBorder)
            Button {
                do {
                    try uploads.enqueue(
                        localFileURLs: [movie],
                        albumId: album.id,
                        title: job.title.trimmingCharacters(in: .whitespacesAndNewlines)
                    )
                    job.queued = true
                    job.error = nil
                } catch {
                    job.error = MovieCreation.message(for: error, fallback: String(localized: "Could not save this to your uploads. Check that your device has free space, then try again."))
                }
            } label: {
                Label("Upload to \(album.name)", systemImage: "arrow.up.circle")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.glassProminent)
            .disabled(job.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || job.queued)
            if job.queued { Label("Added to uploads", systemImage: "checkmark.circle").foregroundStyle(Color.tape) }
            Button(job.saved ? String(localized: "Saved to Photos") : String(localized: "Save to Photos"), systemImage: "square.and.arrow.down") { job.save(movie) }
                .buttonStyle(.glass).disabled(job.saving || job.saved)
            Button("Make another movie", systemImage: "arrow.counterclockwise") {
                job.reset()
            }.buttonStyle(.glass).disabled(job.saving)
        }
    }
}

struct MovieStylePicker: View {
    @Binding var mood: MovieMood
    @Binding var length: Int
    var body: some View {
        MoodPicker(mood: $mood)
        Picker("Movie length", selection: $length) {
            Text("≈30s").tag(30)
            Text("≈60s").tag(60)
            Text("≈90s").tag(90)
        }.pickerStyle(.segmented)
    }
}

struct MoodPicker: View {
    @Binding var mood: MovieMood
    var body: some View {
        Text("Set the mood").font(.headline)
        HStack(spacing: 8) {
            ForEach(MovieMood.allCases) { option in
                Button { mood = option } label: { Text(option.name).font(.caption.bold()).padding(.vertical, 4) }
                    .buttonStyle(.glass).tint(mood == option ? Color.brand : Color.tape)
                    .accessibilityAddTraits(mood == option ? .isSelected : [])
            }
        }
    }
}

@MainActor @Observable
final class MovieCreation {
    var albumID: String?
    var albumName: String?
    var stage: String?
    var progress = 0.0
    @ObservationIgnored private var work: Task<Void, Never>?
    private var folder: URL?
    var movie: URL?
    var player: AVPlayer?
    var title = ""
    var error: String?
    var saved = false
    var queued = false
    var saving = false

    func reset() {
        player?.pause(); player = nil; movie = nil
        if let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil; saved = false; queued = false; error = nil
    }

    func create(albumID: String, albumName: String, sources: [MovieSource], mood: MovieMood, length: Int) {
        guard work == nil, !saving else { return }
        reset()
        self.albumID = albumID
        self.albumName = albumName
        progress = 0
        stage = String(localized: "Picking the best moments")
        let inputSources = sources
        let selectedMood = mood
        let target = Double(length)
        let suggestedName = albumName
        let directory = URL.applicationSupportDirectory.appendingPathComponent("Movies/\(UUID().uuidString)")
        folder = directory
        work = Task {
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                var workingDirectory = directory
                try workingDirectory.setResourceValues(values)
                let moments = try await MovieAnalysis.run(sources: inputSources, folder: directory, target: target, mood: selectedMood) { fraction in
                    await MainActor.run { self.progress = fraction * 0.3 }
                }
                try Task.checkCancellation()
                stage = String(localized: "Writing the story"); progress = 0.32
                let story = try await MovieStoryPlanner.make(moments: moments, mood: selectedMood, suggestedName: suggestedName)
                try Task.checkCancellation()
                stage = String(localized: "Rendering"); progress = 0.4
                let result = try await MovieRenderer.render(story: story, mood: selectedMood, target: target, folder: directory) { fraction in
                    await MainActor.run { self.progress = 0.4 + fraction * 0.6 }
                }
                try Task.checkCancellation()
                title = story.title
                movie = result
                player = AVPlayer(url: result)
                // Keep only the preview; upload copies it into its own durable queue.
                for url in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) where url != result {
                    try? FileManager.default.removeItem(at: url)
                }
            } catch {
                if !Task.isCancelled { self.error = Self.message(for: error, fallback: String(localized: "Something went wrong while making your movie. Please try again.")) }
                try? FileManager.default.removeItem(at: directory)
            }
            stage = nil
            work = nil
        }
    }

    func cancel() { work?.cancel() }

    func save(_ url: URL) {
        saving = true
        Task {
            defer { saving = false }
            do {
                try await Self.saveToPhotos(url)
                saved = true
            } catch { self.error = Self.message(for: error, fallback: String(localized: "Could not save your film to this device.")) }
        }
    }

    static func saveToPhotos(_ url: URL) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { throw APIError.server(String(localized: "Allow Photos access in Settings to save your film.")) }
        try await PHPhotoLibrary.shared().performChanges { @Sendable in PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url) }
    }

    /// Our own messages are written for people. System errors only name a code, so they go to the log.
    static func message(for error: any Error, fallback: String) -> String {
        if let error = error as? APIError { return error.localizedDescription }
        Logger(subsystem: "com.vhsfamily.app", category: "movie").error("Highlights video failed: \(String(describing: error))")
        return fallback
    }
}
