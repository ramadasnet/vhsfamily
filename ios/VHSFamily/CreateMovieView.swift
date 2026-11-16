import SwiftUI
import PhotosUI
import AVKit
import Observation

struct CreateMovieView: View {
    @Environment(Session.self) private var session
    @Environment(UploadQueue.self) private var uploads
    @Environment(MovieCreation.self) private var job
    @State private var identifiers: [String]
    private let suggestedAlbumName: String?
    private let suggestedAlbumID: String?
    @State private var selection: [PhotosPickerItem] = []
    @State private var picking = false
    @State private var mood = MovieMood.warm
    @State private var length = 30
    @State private var choosingAlbum = false
    @State private var albums: [AlbumDTO] = []
    @State private var albumID = ""
    @State private var newAlbumName = ""
    @State private var settings = false

    init(preselectedAssetIdentifiers: [String] = [], suggestedAlbumName: String? = nil, suggestedAlbumID: String? = nil) {
        _identifiers = State(initialValue: preselectedAssetIdentifiers)
        self.suggestedAlbumName = suggestedAlbumName
        self.suggestedAlbumID = suggestedAlbumID
        _newAlbumName = State(initialValue: suggestedAlbumName ?? "")
    }

    var body: some View {
        NavigationStack {
            ZStack {
                CinemaBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 26) {
                        Label("THE DIRECTOR'S CUT", systemImage: "sparkles")
                            .font(.system(.caption2, design: .monospaced).bold()).tracking(2).foregroundStyle(Color.tape)
                        if let stage = job.stage {
                            progressView(stage)
                        } else if let movie = job.movie {
                            resultView(movie)
                        } else {
                            setupView
                        }
                        if let error = job.error { ErrorBanner(message: error) }
                    }.padding(22)
                }
            }.navigationTitle("Create")
                .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Settings", systemImage: "person.crop.circle") { settings = true } } }
                .sheet(isPresented: $settings) { SettingsView() }
                .sheet(isPresented: $choosingAlbum) { [albums] in albumSheet(albums) }
                .photosPicker(isPresented: $picking, selection: $selection, matching: .any(of: [.images, .videos]), preferredItemEncoding: .current, photoLibrary: .shared())
                .onChange(of: selection) {
                    guard !selection.isEmpty else { return }
                    identifiers = selection.compactMap(\.itemIdentifier)
                    job.error = identifiers.count == selection.count ? nil : String(localized: "Some memories are unavailable. Check Photos access and try again.")
                }
                .onDisappear { job.player?.pause() }
        }
    }

    private var setupView: some View {
        VStack(alignment: .leading, spacing: 24) {
            TapeArtwork(large: true).frame(height: 220).clipShape(.rect(cornerRadius: 24))
            Text("Your memories. A little movie magic.").font(.system(.largeTitle, design: .serif).bold())
            Text("Made entirely on your iPhone. Pick photos and videos; we will find the moments worth rewinding.")
                .foregroundStyle(.secondary)
            Button {
                Task {
                    let status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
                    if status == .authorized || status == .limited { picking = true }
                    else { job.error = String(localized: "Allow Photos access in Settings to add original videos.") }
                }
            } label: {
                Label(identifiers.isEmpty ? String(localized: "Choose memories") : String(localized: "Change selection"), systemImage: "photo.on.rectangle.angled")
                    .frame(maxWidth: .infinity).padding(.vertical, 8)
            }.buttonStyle(.glass)
            if !identifiers.isEmpty { Text("\(identifiers.count) memories selected").font(.system(.caption, design: .monospaced)).foregroundStyle(Color.tape) }
            Text("Set the mood").font(.headline)
            HStack(spacing: 8) {
                ForEach(MovieMood.allCases) { option in
                    Button { mood = option } label: { Text(option.name).font(.caption.bold()).padding(.vertical, 4) }
                        .buttonStyle(.glass).tint(mood == option ? Color.brand : Color.tape)
                        .accessibilityAddTraits(mood == option ? .isSelected : [])
                }
            }
            Picker("Movie length", selection: $length) {
                Text("≈30s").tag(30)
                Text("≈60s").tag(60)
                Text("≈90s").tag(90)
            }.pickerStyle(.segmented)
            Text("Short selections may make a shorter film. Original video audio stays with your memories.")
                .font(.caption).foregroundStyle(.secondary)
            Button("Make my movie", systemImage: "wand.and.stars") { job.create(identifiers: identifiers, mood: mood, length: length, suggestedAlbumName: suggestedAlbumName, suggestedAlbumID: suggestedAlbumID) }
                .buttonStyle(.glassProminent).disabled(identifiers.isEmpty)
        }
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
            Button("Upload to album", systemImage: "arrow.up.circle") {
                Task {
                    do {
                        albums = try await session.api.request("/api/albums")
                        albumID = job.suggestedAlbumID.flatMap { id in albums.contains { $0.id == id } ? id : nil } ?? (job.suggestedAlbumName == nil ? (albums.first?.id ?? "") : "")
                        if newAlbumName.isEmpty { newAlbumName = job.suggestedAlbumName ?? "" }
                        choosingAlbum = true
                    } catch { job.error = error.localizedDescription }
                }
            }.buttonStyle(.glassProminent).disabled(job.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if job.queued { Label("Added to Uploads", systemImage: "checkmark.circle").foregroundStyle(Color.tape) }
            Button(job.saved ? String(localized: "Saved to Photos") : String(localized: "Save to Photos"), systemImage: "square.and.arrow.down") { job.save(movie) }
                .buttonStyle(.glass).disabled(job.saving || job.saved)
            Button("Make another movie", systemImage: "arrow.counterclockwise") {
                job.reset()
            }.buttonStyle(.glass).disabled(job.saving)
        }
    }

    private func albumSheet(_ choices: [AlbumDTO]) -> some View {
        NavigationStack {
            Form {
                Picker("Album", selection: $albumID) {
                    Text("New album").tag("")
                    ForEach(choices) { album in Text(album.name).tag(album.id) }
                }
                if albumID.isEmpty { TextField("Album name", text: $newAlbumName) }
                if let error = job.error { Text(error).foregroundStyle(.red) }
                Button("Upload to album") {
                    guard let movie = job.movie else { return }
                    do {
                        try uploads.enqueue(localFileURLs: [movie], albumId: albumID.isEmpty ? nil : albumID, newAlbumName: albumID.isEmpty ? newAlbumName : nil, title: job.title.trimmingCharacters(in: .whitespacesAndNewlines))
                        job.queued = true; choosingAlbum = false; job.error = nil
                    } catch { job.error = error.localizedDescription }
                }.disabled(albumID.isEmpty && newAlbumName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }.navigationTitle("Give it a home")
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { choosingAlbum = false } } }
        }.presentationDetents([.medium, .large])
    }

}

@MainActor @Observable
final class MovieCreation {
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
    private(set) var suggestedAlbumName: String?
    private(set) var suggestedAlbumID: String?

    func reset() {
        player?.pause(); player = nil; movie = nil
        if let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil; saved = false; queued = false; error = nil
    }

    func create(identifiers: [String], mood: MovieMood, length: Int, suggestedAlbumName: String?, suggestedAlbumID: String?) {
        guard work == nil else { return }
        self.suggestedAlbumName = suggestedAlbumName
        self.suggestedAlbumID = suggestedAlbumID
        error = nil; progress = 0
        stage = String(localized: "Picking the best moments")
        let ids = identifiers
        let selectedMood = mood
        let target = Double(length)
        let suggestedName = suggestedAlbumName
        let directory = URL.applicationSupportDirectory.appendingPathComponent("Movies/\(UUID().uuidString)")
        folder = directory
        work = Task {
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                var workingDirectory = directory
                try workingDirectory.setResourceValues(values)
                let moments = try await MovieAnalysis.run(identifiers: ids, folder: directory, target: target, mood: selectedMood) { fraction in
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
                if !Task.isCancelled { self.error = error.localizedDescription }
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
                let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
                guard status == .authorized || status == .limited else { throw APIError.server(String(localized: "Allow Photos access in Settings to save your film.")) }
                try await PHPhotoLibrary.shared().performChanges { @Sendable in PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url) }
                saved = true
            } catch { self.error = error.localizedDescription }
        }
    }
}
