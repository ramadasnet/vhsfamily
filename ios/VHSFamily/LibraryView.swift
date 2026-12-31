import SwiftUI
import AVKit
import PhotosUI
import Photos

/// Root signed-in container: Albums is the single top-level screen (no bottom tab bar).
struct LibraryTabs: View {
    @Environment(HolidayDetector.self) private var holidays
    @State private var movieCreation = MovieCreation()
    var body: some View {
        @Bindable var holidays = holidays
        AlbumsView()
            .sheet(item: $holidays.presentedTrip) { TripSheet(trip: $0) }
            .environment(movieCreation)
    }
}

struct AlbumsView: View {
    @Environment(Session.self) private var session
    @Environment(UploadQueue.self) private var uploads
    @Environment(HolidayDetector.self) private var holidays
    @State private var albums: [AlbumDTO] = []
    @State private var loading = true
    @State private var error: String?
    @State private var newAlbum = false
    @State private var settings = false
    @State private var showUploads = false

    private var userJobs: [UploadJob] {
        uploads.jobs.filter { $0.userID == session.user?.id && $0.server == session.api.baseURL }.reversed()
    }

    var body: some View {
        NavigationStack {
            ZStack {
                CinemaBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        UploadStatusBanner(jobs: userJobs, storageError: uploads.storageError) { showUploads = true }
                        if let trip = holidays.pendingTrip {
                            Button { holidays.presentedTrip = trip } label: {
                                VStack(alignment: .leading, spacing: 10) {
                                    Label("A holiday worth rewinding", systemImage: "airplane.arrival").font(.headline)
                                    Text(trip.suggestedName).font(.system(.subheadline, design: .serif))
                                    Text("Choose memories").font(.caption.bold())
                                }.frame(maxWidth: .infinity, alignment: .leading).padding(20)
                            }.buttonStyle(.glass)
                        }
                        if holidays.homeName == nil {
                            VStack(alignment: .leading, spacing: 12) {
                                Label("A home base for your memories", systemImage: "house").font(.headline)
                                Text("Set your home city to recognise a holiday. If location is unavailable, we can find home from recent Photos locations.").font(.callout).foregroundStyle(.secondary)
                                Button("Use current location", systemImage: "location") { holidays.requestHome() }.buttonStyle(.glass).disabled(holidays.locatingHome)
                                if let error = holidays.error { ErrorBanner(message: error) }
                            }.padding(18).glassEffect(in: .rect(cornerRadius: 22))
                        }
                        HStack {
                            Label("THE HOME COLLECTION", systemImage: "record.circle").font(.system(.caption2, design: .monospaced).bold()).tracking(2).foregroundStyle(Color.tape)
                            Spacer()
                            Text(albums.count, format: .number).font(.system(.caption, design: .monospaced)).foregroundStyle(.secondary)
                        }
                        if let error {
                            ErrorBanner(message: error)
                            Button("Try again") { Task { await load() } }.buttonStyle(.glass)
                        }
                        if loading { ProgressView().frame(maxWidth: .infinity).padding(80) }
                        else if albums.isEmpty && error == nil {
                            CollectionEmpty(title: "Your stories start here.", subtitle: "Make an album for a holiday, a milestone, or just an ordinary, wonderful day.")
                            Button { newAlbum = true } label: {
                                Label("Make your first album", systemImage: "plus").frame(maxWidth: .infinity).padding(.vertical, 10)
                            }.buttonStyle(.glassProminent)
                        } else {
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 155), spacing: 18)], spacing: 26) {
                                ForEach(albums) { album in
                                    NavigationLink(value: album) {
                                        VStack(alignment: .leading, spacing: 0) {
                                            AuthenticatedImage(path: album.coverUrl).frame(height: 166)
                                            VStack(alignment: .leading, spacing: 5) {
                                                Text(album.name).font(.system(.subheadline, design: .monospaced).bold()).lineLimit(2).foregroundStyle(.black)
                                                Text("\(album.videoCount) films").font(.caption2).foregroundStyle(.black.opacity(0.6))
                                            }.padding(12).frame(maxWidth: .infinity, minHeight: 68, alignment: .leading).background(Color.tape)
                                        }.clipShape(RoundedRectangle(cornerRadius: 18))
                                    }.buttonStyle(.plain)
                                }
                            }
                        }
                    }.padding(22)
                }.refreshable { await load() }
            }
            .navigationTitle("Albums")
            .navigationDestination(for: AlbumDTO.self) { AlbumDetailView(album: $0) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Image("BrandMark").resizable().frame(width: 32, height: 32).accessibilityLabel("VHS Family")
                }.sharedBackgroundVisibility(.hidden)
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if !userJobs.isEmpty || uploads.storageError != nil {
                        Button("Uploads", systemImage: "arrow.up.circle") { showUploads = true }
                    }
                    Button("New album", systemImage: "plus") { newAlbum = true }
                    Button("Settings", systemImage: "person.crop.circle") { settings = true }
                }
            }
            .sheet(isPresented: $newAlbum) { NewAlbumView { album in albums.insert(album, at: 0) } }
            .sheet(isPresented: $settings) { SettingsView() }
            .sheet(isPresented: $showUploads) { UploadsView() }
            .task { holidays.foreground(); await load() }
            .onChange(of: uploads.revision) { Task { await load() } }
        }
    }
    private func load() async {
        error = nil
        defer { loading = false }
        do { albums = try await session.api.request("/api/albums") }
        catch { self.error = error.localizedDescription }
    }
}

struct AlbumVideoPlayer: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    let path: String
    var position = 0.0
    @State private var player: AVPlayer?
    @State private var error: String?
    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            if let player { VideoPlayer(player: player).ignoresSafeArea() }
            else if let error { ErrorBanner(message: error).padding(.horizontal, 22).frame(maxHeight: .infinity) }
            else { ProgressView().tint(.white).frame(maxWidth: .infinity, maxHeight: .infinity) }
            Button { dismiss() } label: { Image(systemName: "xmark").font(.headline).padding(12) }
                .buttonStyle(.glass).padding(16).accessibilityLabel(Text("Close"))
        }
        .task {
            do {
                let player = AVPlayer(playerItem: try session.api.playerItem(path))
                if position > 1 {
                    await player.seek(to: CMTime(seconds: position, preferredTimescale: 600))
                }
                self.player = player
                player.play()
            } catch { self.error = error.localizedDescription }
        }
        .onDisappear { player?.pause(); player = nil }
    }
}

struct AlbumPhotoViewer: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    let photo: VideoDTO
    @State private var image: UIImage?
    @State private var error: String?
    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let image {
                Image(uiImage: image).resizable().scaledToFit().ignoresSafeArea()
            } else if let error {
                ErrorBanner(message: error).padding(.horizontal, 22)
            } else {
                ProgressView().tint(.white)
            }
        }
        .overlay(alignment: .topTrailing) {
            Button { dismiss() } label: { Image(systemName: "xmark").font(.headline).padding(12) }
                .buttonStyle(.glass).padding(16).accessibilityLabel(Text("Close"))
        }
        .overlay(alignment: .bottomLeading) {
            VStack(alignment: .leading, spacing: 4) {
                Text(photo.title).font(.headline).foregroundStyle(.white)
                Text(photo.uploadedByName).font(.caption).foregroundStyle(.secondary)
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.black.opacity(0.55))
        }
        .task {
            do {
                let original = try await session.api.image(photo.streamUrl)
                // Camera originals decode to hundreds of megabytes, so show a display-sized copy.
                let scale = min(1, 2800 / max(original.size.width, original.size.height, 1))
                let size = CGSize(width: original.size.width * scale, height: original.size.height * scale)
                if scale < 1, let preview = await original.byPreparingThumbnail(ofSize: size) { image = preview } else { image = original }
            }
            catch { self.error = error.localizedDescription }
        }
    }
}

struct AlbumDetailView: View {
    @Environment(Session.self) private var session
    @Environment(UploadQueue.self) private var uploads
    let album: AlbumDTO
    @State private var detail: AlbumDetail?
    @State private var error: String?
    @State private var loading = true
    @State private var picking = false
    @State private var selection: [PhotosPickerItem] = []
    @State private var queued = false
    @State private var playing: VideoDTO?
    @State private var viewingPhoto: VideoDTO?
    @State private var showUploads = false

    private var albumJobs: [UploadJob] {
        uploads.jobs.filter { $0.userID == session.user?.id && $0.server == session.api.baseURL && $0.albumId == album.id }.reversed()
    }

    private var hasReadyMedia: Bool {
        detail?.allMedia.contains { $0.status == "ready" && $0.source != "highlights" } == true
    }

    private var mediaSummary: String {
        let videoCount = detail?.videos.count ?? album.videoCount
        let photoCount = detail?.photos.count ?? 0
        if videoCount > 0 && photoCount > 0 {
            return "\(String(localized: "\(videoCount) films")) · \(String(localized: "\(photoCount) photos"))"
        }
        if photoCount > 0 {
            return String(localized: "\(photoCount) photos")
        }
        return String(localized: "\(videoCount) films")
    }

    var body: some View {
        ZStack {
            CinemaBackground()
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    AuthenticatedImage(path: album.coverUrl).frame(height: 224).clipShape(RoundedRectangle(cornerRadius: 24))
                        .overlay(alignment: .bottomLeading) {
                            Label("FAMILY ORIGINAL", systemImage: "play.rectangle").font(.system(.caption2, design: .monospaced).bold()).tracking(2)
                                .padding(12).glassEffect().padding(16)
                        }
                    VStack(alignment: .leading, spacing: 10) {
                        Text(album.name).font(.system(.largeTitle, design: .serif).bold())
                        if let description = album.description, !description.isEmpty { Text(description).foregroundStyle(.secondary) }
                        Text(mediaSummary).font(.system(.caption, design: .monospaced)).foregroundStyle(Color.tape)
                    }
                    VStack(spacing: 12) {
                        Button {
                            Task {
                                let authorization = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
                                if authorization == .authorized || authorization == .limited { picking = true }
                                else { error = String(localized: "Allow Photos access in Settings to add photos and videos.") }
                            }
                        } label: { Label("Add media", systemImage: "plus").frame(maxWidth: .infinity).padding(.vertical, 8) }
                            .buttonStyle(.glassProminent)

                        NavigationLink {
                            // A film saved from the cloud is not material for the next one.
                            CreateMovieView(album: album, media: (detail?.allMedia ?? []).filter { $0.source != "highlights" })
                        } label: {
                            Label("Create highlights", systemImage: "sparkles").frame(maxWidth: .infinity).padding(.vertical, 8)
                        }
                        .buttonStyle(.glass)
                        .disabled(!hasReadyMedia)
                    }
                    UploadStatusBanner(jobs: albumJobs, storageError: uploads.storageError) { showUploads = true }
                    if queued && albumJobs.allSatisfy(\.terminal) {
                        Button { showUploads = true } label: {
                            Label("Added to uploads", systemImage: "checkmark.circle").font(.callout).foregroundStyle(Color.tape)
                        }.buttonStyle(.plain)
                    }
                    if let error { ErrorBanner(message: error); Button("Try again") { Task { await load() } }.buttonStyle(.glass) }
                    if loading { ProgressView().frame(maxWidth: .infinity) }
                    else if let detail, detail.videos.isEmpty && detail.photos.isEmpty {
                        Divider().overlay(.white.opacity(0.1))
                        VStack(spacing: 14) {
                            Image(systemName: "film.stack").font(.largeTitle).foregroundStyle(Color.tape)
                            Text("The opening scene awaits.").font(.title3.bold())
                            Text("This album is ready for its first family memory.").font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                        }.padding(30).frame(maxWidth: .infinity).glassEffect(in: .rect(cornerRadius: 24))
                    } else if let detail {
                        ForEach(detail.videos) { video in
                            Button { playing = video } label: {
                                HStack(spacing: 16) {
                                    AuthenticatedImage(path: video.thumbnailUrl).frame(width: 132, height: 82).clipShape(RoundedRectangle(cornerRadius: 12))
                                        .overlay(alignment: .bottomTrailing) {
                                            if let seconds = video.durationSec {
                                                Text(Duration.seconds(seconds).formatted(.time(pattern: .minuteSecond)))
                                                    .font(.system(.caption2, design: .monospaced)).padding(5).background(.black.opacity(0.7), in: Capsule()).padding(6)
                                            }
                                        }
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text(video.title).font(.headline)
                                        Text(video.uploadedByName).font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer(minLength: 0)
                                    Image(systemName: "play.circle.fill").font(.title2).foregroundStyle(Color.tape)
                                }.contentShape(.rect)
                            }.buttonStyle(.plain).disabled(video.status != "ready")
                                .accessibilityLabel(Text("Play \(video.title)"))
                        }
                        if !detail.photos.isEmpty {
                            Label("PHOTOS", systemImage: "photo.on.rectangle")
                                .font(.system(.caption2, design: .monospaced).bold())
                                .tracking(2)
                                .foregroundStyle(Color.tape)
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                                ForEach(detail.photos) { photo in
                                    Button { viewingPhoto = photo } label: {
                                        AuthenticatedImage(path: photo.thumbnailUrl ?? photo.streamUrl)
                                            .aspectRatio(1, contentMode: .fill)
                                            .clipShape(RoundedRectangle(cornerRadius: 12))
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(photo.status != "ready")
                                    .opacity(photo.status == "ready" ? 1 : 0.5)
                                    .accessibilityLabel(Text("View \(photo.title)"))
                                }
                            }
                        }
                    }
                }.padding(22)
            }.refreshable { await load() }
        }.navigationTitle("Album").navigationBarTitleDisplayMode(.inline).task { await load() }
            .fullScreenCover(item: $playing) { video in
                AlbumVideoPlayer(path: video.streamUrl, position: video.progress.map { $0.completed ? 0 : $0.positionSec } ?? 0)
            }
            .fullScreenCover(item: $viewingPhoto) { photo in AlbumPhotoViewer(photo: photo) }
            .sheet(isPresented: $showUploads) { UploadsView() }
            .photosPicker(isPresented: $picking, selection: $selection, matching: .any(of: [.images, .videos]), preferredItemEncoding: .current, photoLibrary: .shared())
            .onChange(of: selection) {
                guard !selection.isEmpty else { return }
                do {
                    let identifiers = selection.compactMap(\.itemIdentifier)
                    let fetched = PHAsset.fetchAssets(withLocalIdentifiers: identifiers, options: nil)
                    var assets: [PHAsset] = []
                    fetched.enumerateObjects { asset, _, _ in assets.append(asset) }
                    guard assets.count == selection.count else {
                        throw APIError.server(String(localized: "Some media items are unavailable. Allow access to them in Photos settings and try again."))
                    }
                    try uploads.enqueue(assets: assets, albumId: album.id)
                    queued = true
                    error = nil
                } catch { self.error = error.localizedDescription }
                selection = []
            }
            .onChange(of: uploads.revision) { Task { await load() } }
    }
    private func load() async {
        error = nil
        defer { loading = false }
        do { detail = try await session.api.request("/api/albums/\(album.id)") }
        catch { self.error = error.localizedDescription }
    }
}

struct NewAlbumView: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var description = ""
    @State private var saving = false
    @State private var error: String?
    let onCreated: (AlbumDTO) -> Void
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Album name", text: $name).onChange(of: name) { _, value in name = String(value.prefix(80)) }
                    TextField("A few words about these memories", text: $description, axis: .vertical).lineLimit(3...5)
                        .onChange(of: description) { _, value in description = String(value.prefix(500)) }
                } header: { Text("A label for the memories") } footer: { Text("Give your family memories a place to belong.") }
                if let error { Section { ErrorBanner(message: error) } }
            }.navigationTitle("New album").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                    ToolbarItem(placement: .confirmationAction) {
                        Button { Task { await save() } } label: {
                            if saving { ProgressView() } else { Text("Create") }
                        }.buttonStyle(.glassProminent).disabled(saving || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
        }
    }
    private func save() async {
        saving = true
        defer { saving = false }
        do {
            struct Body: Encodable { let name: String; let description: String? }
            let album: AlbumDTO = try await session.api.request("/api/albums", method: "POST", body: JSONEncoder().encode(Body(name: name.trimmingCharacters(in: .whitespacesAndNewlines), description: description.isEmpty ? nil : description)))
            onCreated(album)
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
