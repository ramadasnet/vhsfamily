import SwiftUI
import Photos

struct TripSheet: View {
    let trip: HolidayTrip
    @Environment(Session.self) private var session
    @Environment(UploadQueue.self) private var uploads
    @Environment(HolidayDetector.self) private var holidays
    @Environment(\.dismiss) private var dismiss
    @State private var assets: [PHAsset]
    @State private var selected: Set<String>
    @State private var albums: [AlbumDTO] = []
    @State private var albumID = ""
    @State private var albumName: String
    @State private var error: String?
    @State private var movie: MovieInput?

    private struct MovieInput: Identifiable {
        let id = UUID()
        let identifiers: [String]
        let name: String
        let albumID: String?
    }

    init(trip: HolidayTrip) {
        self.trip = trip
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "creationDate >= %@ AND creationDate <= %@", trip.start as NSDate, trip.end as NSDate)
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        let fetched = PHAsset.fetchAssets(with: options)
        var assets: [PHAsset] = []
        fetched.enumerateObjects { asset, _, _ in
            if asset.mediaType == .image || asset.mediaType == .video { assets.append(asset) }
        }
        _assets = State(initialValue: assets)
        _selected = State(initialValue: Set(assets.map(\.localIdentifier)))
        _albumName = State(initialValue: trip.suggestedName)
    }

    private var selectedAssets: [PHAsset] { assets.filter { selected.contains($0.localIdentifier) } }
    private var destinationValid: Bool { !albumID.isEmpty || !albumName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            ZStack {
                CinemaBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        Label("WELCOME BACK", systemImage: "location.circle").font(.system(.caption2, design: .monospaced).bold()).tracking(2).foregroundStyle(Color.tape)
                        Text(trip.place).font(.system(.largeTitle, design: .serif).bold())
                        Text("\(trip.start.formatted(date: .abbreviated, time: .omitted)) – \(trip.end.formatted(date: .abbreviated, time: .omitted))").foregroundStyle(.secondary)
                        Text("A holiday worth rewinding. Your memories are already selected; keep your favourites.")
                            .foregroundStyle(Color.tape)
                        HStack {
                            Text("\(selected.count) selected").font(.system(.caption, design: .monospaced))
                            Spacer()
                            Button(selected.count == assets.count ? String(localized: "Deselect all") : String(localized: "Select all")) {
                                selected = selected.count == assets.count ? [] : Set(assets.map(\.localIdentifier))
                            }.font(.caption).buttonStyle(.glass)
                        }
                        if assets.isEmpty {
                            Text("No accessible memories for these dates. Check Photos access in Settings.").foregroundStyle(.secondary)
                        }
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 10)], spacing: 10) {
                            ForEach(assets, id: \.localIdentifier) { asset in
                                Button {
                                    if selected.contains(asset.localIdentifier) { selected.remove(asset.localIdentifier) }
                                    else { selected.insert(asset.localIdentifier) }
                                } label: {
                                    TripThumbnail(asset: asset).frame(height: 108).clipped()
                                        .overlay(alignment: .topTrailing) {
                                            Image(systemName: selected.contains(asset.localIdentifier) ? "checkmark.circle.fill" : "circle")
                                                .symbolRenderingMode(.palette).foregroundStyle(.white, Color.brand).padding(7)
                                        }
                                        .overlay(alignment: .bottomLeading) {
                                            if asset.mediaType == .video { Image(systemName: "video.fill").foregroundStyle(.white).padding(7) }
                                        }.clipShape(.rect(cornerRadius: 14))
                                }.buttonStyle(.plain)
                                    .accessibilityLabel(asset.mediaType == .video ? String(localized: "Trip video") : String(localized: "Trip photo"))
                                    .accessibilityAddTraits(selected.contains(asset.localIdentifier) ? .isSelected : [])
                            }
                        }
                        VStack(alignment: .leading, spacing: 14) {
                            Picker("Album", selection: $albumID) {
                                Text("New album").tag("")
                                ForEach(albums) { Text($0.name).tag($0.id) }
                            }.tint(Color.tape)
                            if albumID.isEmpty { TextField("Album name", text: $albumName).textFieldStyle(.roundedBorder) }
                        }.padding(18).glassEffect(in: .rect(cornerRadius: 20))
                        if let error { ErrorBanner(message: error) }
                        Button("Upload videos", systemImage: "arrow.up.circle") {
                            do {
                                try uploads.enqueue(assets: selectedAssets.filter { $0.mediaType == .video }, albumId: albumID.isEmpty ? nil : albumID, newAlbumName: albumID.isEmpty ? albumName : nil)
                                holidays.markActioned(trip.id)
                                dismiss()
                            } catch { self.error = error.localizedDescription }
                        }.buttonStyle(.glassProminent).disabled(!destinationValid || !selectedAssets.contains { $0.mediaType == .video })
                        Button("Create a movie", systemImage: "sparkles") {
                            holidays.markActioned(trip.id)
                            movie = MovieInput(identifiers: selectedAssets.map(\.localIdentifier), name: albumID.isEmpty ? albumName : trip.suggestedName, albumID: albumID.isEmpty ? nil : albumID)
                        }.buttonStyle(.glass).disabled(!destinationValid || selected.isEmpty)
                        Text("Only selected videos are uploaded. Photos can become a movie, entirely on your iPhone.")
                            .font(.caption).foregroundStyle(.secondary)
                    }.padding(22)
                }
            }.navigationTitle("Your holiday").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Not now") { holidays.markActioned(trip.id); dismiss() } } }
                .task {
                    do { albums = try await session.api.request("/api/albums") }
                    catch { self.error = error.localizedDescription }
                }
                .fullScreenCover(item: $movie) { input in
                    CreateMovieView(preselectedAssetIdentifiers: input.identifiers, suggestedAlbumName: input.name, suggestedAlbumID: input.albumID)
                        .overlay(alignment: .topLeading) {
                            Button("Close", systemImage: "xmark") { movie = nil; dismiss() }
                                .labelStyle(.iconOnly).buttonStyle(.glass).padding(.leading, 20).padding(.top, 8)
                        }
                }
                .onDisappear { holidays.markActioned(trip.id) }
        }
    }
}

private struct TripThumbnail: View {
    let asset: PHAsset
    @State private var image: UIImage?
    @State private var request: PHImageRequestID?
    var body: some View {
        GeometryReader { geometry in
            ZStack {
                Color.white.opacity(0.06)
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                        .frame(width: geometry.size.width, height: geometry.size.height).clipped()
                } else { Image(systemName: "photo").foregroundStyle(Color.tape) }
            }
        }
        .onAppear {
            let options = PHImageRequestOptions()
            options.isNetworkAccessAllowed = true
            options.deliveryMode = .highQualityFormat
            request = PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 300, height: 300), contentMode: .aspectFill, options: options) { @Sendable image, _ in
                Task { @MainActor in self.image = image }
            }
        }
        .onDisappear { if let request { PHImageManager.default().cancelImageRequest(request) } }
    }
}
