import AVKit
import SwiftUI

/// Makes a film of the album in the cloud and shows the ones that are being made or not saved yet.
struct CloudHighlightsView: View {
    let album: AlbumDTO
    let media: [VideoDTO]
    @Bindable var model: CloudHighlights
    @Binding var mood: MovieMood
    @Binding var length: Int
    var onSaved: () -> Void = {}
    @State private var title = ""
    @State private var chosen: MusicChoice?
    @State private var hasChosen = false
    @State private var pickingMusic = false
    @State private var agreeing = false
    @State private var choosingPrivacy = false
    @State private var changing: CloudFilm?

    private var music: Binding<MusicChoice?> {
        Binding { hasChosen ? chosen : model.suggestedMusic(for: mood) } set: { chosen = $0; hasChosen = true }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            Text(album.name).font(.system(.largeTitle, design: .serif).bold())
            if let error = model.error { ErrorBanner(message: error) }
            if let notice = model.notice {
                Label(notice, systemImage: "checkmark.circle").font(.callout).foregroundStyle(Color.tape)
            }
            if model.stale && model.making {
                Text("We can't check on your film right now. It's still being made, and we keep trying.").font(.caption).foregroundStyle(.secondary)
            }
            ForEach(model.films) { film in
                CloudFilmCard(film: film, model: model, onSaved: onSaved) { changing = film }
            }
            if let cloud = model.cloud {
                if cloud.available { if !model.making { newFilm(cloud) } }
                else if cloud.needsPremium { Text("Making films in the cloud is part of Premium.").foregroundStyle(.secondary) }
                if cloud.consent.stored {
                    // Without the feature there is no wording to choose by, but consent given before can still be taken back.
                    if cloud.available { Button("Privacy choices", systemImage: "hand.raised") { choosingPrivacy = true }.buttonStyle(.glass) }
                    else { Button("Withdraw consent", systemImage: "hand.raised") { Task { await model.withdraw() } }.buttonStyle(.glass).disabled(model.pending) }
                }
            }
        }
        .sheet(isPresented: $pickingMusic) {
            NavigationStack {
                MusicPicker(model: model, mood: mood, selection: music)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { pickingMusic = false } } }
            }
        }
        .sheet(isPresented: $agreeing) { CloudConsentView(model: model) { await start() } }
        .sheet(isPresented: $choosingPrivacy) { CloudConsentView(model: model, next: nil) }
        .sheet(item: $changing) { ChangeCloudFilmView(film: $0, media: media, model: model) }
        .task { if model.music == nil { await model.loadMusic() } }
    }

    @ViewBuilder private func newFilm(_ cloud: AlbumHighlights.Cloud) -> some View {
        if !media.contains(where: { $0.status == "ready" }) {
            Text("Add photos or videos to this album first.").foregroundStyle(.secondary)
        } else if cloud.filmsLeft == 0 {
            Text("You've made \(cloud.limits.films) films of this album this month.")
            Text("You can make the next one from \(Self.nextMonth).").foregroundStyle(.secondary)
        } else {
            Text("Our servers choose good moments from this album and set them to music. Nothing has to be downloaded, and you can close the app meanwhile.")
                .foregroundStyle(.secondary)
            MovieStylePicker(mood: $mood, length: $length)
            FilmTitleField("Title (optional)", text: $title, limit: 60).textFieldStyle(.roundedBorder)
            MusicRow(model: model, choice: music.wrappedValue) { pickingMusic = true }.disabled(model.pending)
            Button {
                if cloud.consent.given { Task { await start() } } else { agreeing = true }
            } label: { Label("Make my film", systemImage: "wand.and.stars").frame(maxWidth: .infinity).padding(.vertical, 6) }
                .buttonStyle(.glassProminent)
                // Without the list there is no suggestion, and a film never goes without music unless the member chose that.
                .disabled(model.pending || (model.music == nil && !hasChosen))
            Text("You can make \(cloud.filmsLeft) more films of this album this month.").font(.caption).foregroundStyle(.secondary)
        }
    }

    private func start() async {
        if await model.start(NewCloudFilm(mood: mood, seconds: length, title: title, music: music.wrappedValue)) {
            title = ""
            hasChosen = false
        } else if model.needsConsent { agreeing = true }
    }

    /// The first day of the next month. The server counts months in UTC.
    private static var nextMonth: String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let start = calendar.dateInterval(of: .month, for: .now)?.end ?? .now
        var style = Date.FormatStyle.dateTime.day().month(.wide)
        style.timeZone = .gmt
        return start.formatted(style)
    }
}

private struct FilmTitleField: View {
    let label: LocalizedStringKey
    @Binding var text: String
    let limit: Int
    init(_ label: LocalizedStringKey, text: Binding<String>, limit: Int) { self.label = label; _text = text; self.limit = limit }
    var body: some View {
        TextField(label, text: $text).onChange(of: text) { _, value in text = String(value.prefix(limit)) }
    }
}

private struct MusicRow: View {
    let model: CloudHighlights
    let choice: MusicChoice?
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "music.note").foregroundStyle(Color.tape)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Music").font(.caption).foregroundStyle(.secondary)
                    if model.musicFailed { Text("We couldn't load the music.") }
                    else if model.music == nil { ProgressView() }
                    else if let choice { Text(model.item(choice)?.title ?? String(localized: "This music isn't available any more. Choose another track.")) }
                    else { Text("No music") }
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.secondary)
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
        }.buttonStyle(.plain).glassEffect(in: .rect(cornerRadius: 20))
    }
}

/// One film: being made, ready to watch, or failed.
private struct CloudFilmCard: View {
    let film: CloudFilm
    let model: CloudHighlights
    let onSaved: () -> Void
    let change: () -> Void
    @State private var playing = false
    @State private var confirmingDelete = false

    private var stage: LocalizedStringKey {
        switch film.state {
        case "queued": "Waiting for its turn"
        case "looking": "Looking through the album"
        case "choosing": "Choosing the moments"
        default: "Putting the film together"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if film.state == "failed" {
                Text("We couldn't make this film").font(.title3.bold())
                Text(CloudHighlights.reason(film.error)).foregroundStyle(.secondary)
                Text("It doesn't count towards this month's films.").font(.caption).foregroundStyle(.secondary)
                Button("Dismiss") { Task { await model.remove(film) } }.buttonStyle(.glass)
            }
            if film.making {
                HStack {
                    Text(stage).font(.title3.bold())
                    Spacer()
                    Text(film.progress, format: .percent.precision(.fractionLength(0))).font(.system(.caption, design: .monospaced)).foregroundStyle(Color.tape)
                }
                ProgressView(value: min(1, max(0, film.progress))).tint(Color.brand)
                Text("You can close the app. Most films take a few minutes, and large albums take longer.").font(.callout).foregroundStyle(.secondary)
                if film.filmUrl != nil { Text("Below is the film as it was. It stays until the new one is ready.").font(.caption).foregroundStyle(.secondary) }
                Button("Stop", systemImage: "xmark") { Task { await model.stop(film) } }.buttonStyle(.glass)
            }
            if let path = film.filmUrl {
                Button { playing = true } label: {
                    AuthenticatedImage(path: film.posterUrl).frame(height: film.portrait ? 380 : 190)
                        .clipShape(.rect(cornerRadius: 18))
                        .overlay { Image(systemName: "play.circle.fill").font(.system(size: 54)).foregroundStyle(Color.tape) }
                }.buttonStyle(.plain).accessibilityLabel(Text("Play your film"))
                    .fullScreenCover(isPresented: $playing) { AlbumVideoPlayer(path: path) }
                if !film.making { ready }
            }
        }
        .padding(18).frame(maxWidth: .infinity, alignment: .leading).glassEffect(in: .rect(cornerRadius: 24))
        .disabled(model.pending)
        .confirmationDialog("Delete this film?", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { await model.remove(film) } }
        } message: { Text("This can't be undone, and it still counts towards this month's films.") }
    }

    @ViewBuilder private var ready: some View {
        Text(film.title ?? String(localized: "Your film is ready")).font(.system(.title2, design: .serif).bold())
        if let error = film.error { ErrorBanner(message: String(localized: "We couldn't change this film. It's still as it was.") + " " + CloudHighlights.reason(error)) }
        if let expiry = film.expiresAt {
            Text("Only you can see it. It's deleted on \(Date(timeIntervalSince1970: expiry / 1000).formatted(date: .long, time: .omitted)) unless you save it to the album.")
                .font(.callout).foregroundStyle(.secondary)
        }
        if film.skipped > 0 { Text("\(film.skipped) items couldn't be used.").font(.caption).foregroundStyle(.secondary) }
        Button { Task { if await model.save(film) { onSaved() } } } label: {
            Label("Save to album", systemImage: "rectangle.stack.badge.plus").frame(maxWidth: .infinity).padding(.vertical, 6)
        }.buttonStyle(.glassProminent)
        if film.editsLeft > 0 && model.cloud?.available == true && !model.making {
            Button("Change", systemImage: "slider.horizontal.3", action: change).buttonStyle(.glass)
        }
        Button("Save to Photos", systemImage: "square.and.arrow.down") { Task { await model.saveToPhotos(film) } }.buttonStyle(.glass)
        Button("Delete", systemImage: "trash", role: .destructive) { confirmingDelete = true }.buttonStyle(.glass)
    }
}

/// Changes a finished film: its mood, words, music and moments.
private struct ChangeCloudFilmView: View {
    let film: CloudFilm
    let media: [VideoDTO]
    let model: CloudHighlights
    @Environment(\.dismiss) private var dismiss
    @State private var mood: MovieMood
    @State private var title: String
    @State private var subtitle: String
    @State private var music: MusicChoice?
    @State private var kept: Set<String>
    @State private var agreeing = false

    init(film: CloudFilm, media: [VideoDTO], model: CloudHighlights) {
        self.film = film
        self.media = media
        self.model = model
        _mood = State(initialValue: film.mood)
        _title = State(initialValue: film.title ?? "")
        _subtitle = State(initialValue: film.subtitle ?? "")
        _music = State(initialValue: film.music)
        _kept = State(initialValue: Set(film.scenes.map(\.id)))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Mood", selection: $mood) { ForEach(MovieMood.allCases) { Text($0.name).tag($0) } }
                    FilmTitleField("Title", text: $title, limit: 60)
                    FilmTitleField("Line below the title", text: $subtitle, limit: 80)
                    NavigationLink { MusicPicker(model: model, mood: mood, selection: $music) } label: {
                        LabeledContent("Music") {
                            if let music { Text(model.item(music)?.title ?? "–") } else { Text("No music") }
                        }
                    }
                } footer: { Text("You can change this film \(film.editsLeft) more times.") }
                Section {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 92), spacing: 10)], spacing: 10) {
                        ForEach(Array(film.scenes.enumerated()), id: \.element.id) { index, scene in moment(scene.id, scene.mediaId, number: index + 1) }
                    }.padding(.vertical, 6)
                } header: { Text("Moments") } footer: { Text("Tap a moment to leave it out of the film.") }
                if let error = model.error { Section { ErrorBanner(message: error) } }
            }
            .navigationTitle("Change your film").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(model.pending) }
                ToolbarItem(placement: .bottomBar) {
                    Button { if model.cloud?.consent.given == true { Task { await apply() } } else { agreeing = true } } label: {
                        if model.pending { ProgressView() } else { Text("Make the new film") }
                    }.buttonStyle(.glassProminent).disabled(model.pending || kept.isEmpty)
                }
            }
            .interactiveDismissDisabled(model.pending)
            .sheet(isPresented: $agreeing) { CloudConsentView(model: model) { await apply() } }
            .onAppear { model.error = nil }
        }
    }

    private func moment(_ id: String, _ mediaID: String, number: Int) -> some View {
        let on = kept.contains(id)
        let item = media.first { $0.id == mediaID }
        return Button { if on { kept.remove(id) } else { kept.insert(id) } } label: {
            AuthenticatedImage(path: item?.thumbnailUrl ?? (item?.isPhoto == true ? item?.streamUrl : nil)).frame(height: 62)
                .clipShape(.rect(cornerRadius: 10))
                .opacity(on ? 1 : 0.35)
                .overlay(alignment: .topTrailing) {
                    Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(.white, Color.brand).padding(5)
                }
        }.buttonStyle(.plain).accessibilityLabel(Text("Moment \(number)")).accessibilityAddTraits(on ? .isSelected : [])
    }

    private func apply() async {
        let change = CloudFilmChange(
            mood: mood, title: title.trimmingCharacters(in: .whitespacesAndNewlines), subtitle: subtitle.trimmingCharacters(in: .whitespacesAndNewlines),
            music: music, scenes: film.scenes.filter { kept.contains($0.id) }.map { .init(id: $0.id) }
        )
        if await model.change(film, change) { dismiss() }
        else if model.needsConsent { agreeing = true }
    }
}

/// Chooses the music of a film: none, one of the app's tracks, or the member's own.
private struct MusicPicker: View {
    let model: CloudHighlights
    let mood: MovieMood
    @Binding var selection: MusicChoice?
    @State private var player: AVPlayer?
    @State private var playing: MusicChoice?
    @State private var rights = false
    @State private var importing = false
    @State private var uploading = false
    @State private var deleting: MusicItem?
    @State private var error: String?

    var body: some View {
        List {
            if let error { Section { ErrorBanner(message: error) } }
            Section { row(nil) { VStack(alignment: .leading) { Text("No music"); Text("Only the sound of your videos").font(.caption).foregroundStyle(.secondary) } } }
            if let music = model.music {
                Section("Free tracks") {
                    // Tracks that suit the mood come first.
                    ForEach(music.tracks.filter { $0.mood == mood } + music.tracks.filter { $0.mood != mood }, id: \.choice) { track($0) }
                }
                if !music.uploads.isEmpty { Section("Your music") { ForEach(music.uploads, id: \.choice) { track($0) } } }
                if music.upload.available { uploadSection(music) }
            } else if model.musicFailed {
                Section {
                    Text("We couldn't load the music.")
                    Button("Try again") { Task { await model.loadMusic() } }
                }
            } else { ProgressView() }
        }
        .navigationTitle("Music").navigationBarTitleDisplayMode(.inline)
        .task { if model.music == nil { await model.loadMusic() } }
        .fileImporter(isPresented: $importing, allowedContentTypes: (model.music?.upload.types ?? []).compactMap { UTType(mimeType: $0) }) { result in
            switch result {
            case .success(let file): Task { await upload(file) }
            case .failure(let failure): error = CloudHighlights.message(for: failure)
            }
        }
        .confirmationDialog("Delete \(deleting?.title ?? "")?", isPresented: Binding { deleting != nil } set: { if !$0 { deleting = nil } }, titleVisibility: .visible, presenting: deleting) { item in
            Button("Delete", role: .destructive) { Task { await delete(item) } }
        } message: { _ in Text("Films you already made keep their music.") }
        .onReceive(NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification)) { note in
            if let item = note.object as? AVPlayerItem, item === player?.currentItem { silence() }
        }
        .onDisappear { silence() }
        .interactiveDismissDisabled(uploading)
    }

    private func row(_ choice: MusicChoice?, @ViewBuilder label: () -> some View) -> some View {
        Button { selection = choice } label: {
            HStack(spacing: 12) {
                Image(systemName: selection == choice ? "checkmark.circle.fill" : "circle").foregroundStyle(selection == choice ? Color.brand : .secondary)
                label()
                Spacer(minLength: 0)
            }.contentShape(.rect)
        }.buttonStyle(.plain).accessibilityAddTraits(selection == choice ? .isSelected : [])
    }

    private func track(_ item: MusicItem) -> some View {
        HStack {
            row(item.choice) {
                VStack(alignment: .leading) {
                    Text(item.title).lineLimit(1)
                    Text([item.artist, item.mood?.name, Duration.seconds(item.seconds).formatted(.time(pattern: .minuteSecond))].compactMap(\.self).joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Button { if playing == item.choice { silence() } else { Task { await listen(item) } } } label: {
                Image(systemName: playing == item.choice ? "pause.fill" : "play.fill").frame(width: 36, height: 36).contentShape(.rect)
            }.buttonStyle(.plain).foregroundStyle(Color.tape)
                .accessibilityLabel(playing == item.choice ? Text("Pause \(item.title)") : Text("Listen to \(item.title)"))
            if item.kind == "upload" {
                Button { deleting = item } label: { Image(systemName: "trash").frame(width: 36, height: 36).contentShape(.rect) }
                    .buttonStyle(.plain).foregroundStyle(.red).accessibilityLabel(Text("Delete \(item.title)")).disabled(uploading || model.pending)
            }
        }
    }

    private func uploadSection(_ music: MusicLibrary) -> some View {
        Section {
            if music.uploads.count >= music.upload.maxFiles {
                Text("You can keep \(music.upload.maxFiles) tracks. Delete one to upload another.").foregroundStyle(.secondary)
            } else {
                Toggle("I have the right to use this music in a film that I may share.", isOn: $rights).disabled(uploading)
                Button { importing = true } label: {
                    if uploading { HStack { ProgressView(); Text("Uploading…") } } else { Label("Upload music", systemImage: "square.and.arrow.up") }
                }.disabled(!rights || uploading)
            }
        } footer: {
            Text("MP3, M4A, WAV or FLAC, up to \(Int(music.upload.maxBytes / 1_048_576)) MB, between \(Int(music.upload.minSeconds)) seconds and \(Int(music.upload.maxSeconds / 60)) minutes. Only you can use it, and it counts towards your family's storage.")
        }
    }

    private func silence() {
        player?.pause()
        player = nil
        playing = nil
    }

    private func listen(_ item: MusicItem) async {
        silence()
        error = nil
        playing = item.choice
        do {
            let source = try model.api.playerItem(item.url)
            guard try await source.asset.load(.isPlayable) else { throw URLError(.cannotDecodeContentData) }
            // Another track, or silence, may have been chosen meanwhile.
            guard playing == item.choice, player == nil else { return }
            try? AVAudioSession.sharedInstance().setCategory(.playback)
            player = AVPlayer(playerItem: source)
            player?.play()
        } catch {
            guard playing == item.choice, player == nil else { return }
            silence()
            self.error = String(localized: "This track can't be played right now.")
        }
    }

    private func upload(_ file: URL) async {
        uploading = true
        defer { uploading = false }
        error = nil
        do {
            selection = try await model.uploadMusic(file).choice
            rights = false
        } catch { self.error = CloudHighlights.message(for: error) }
    }

    private func delete(_ item: MusicItem) async {
        if playing == item.choice { silence() }
        error = nil
        do {
            try await model.deleteMusic(item)
            if selection == item.choice { selection = nil }
        } catch { self.error = CloudHighlights.message(for: error) }
    }
}

/// What happens with an album when a film is made in the cloud, and what the member agrees to.
private struct CloudConsentView: View {
    let model: CloudHighlights
    /// What the member was about to do. Without it, this is where they look at their choices again.
    let next: (() async -> Void)?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var text: ConsentText?
    @State private var loading = true
    /// Nothing is ticked for the member; choices made earlier are shown as they are.
    @State private var people = false
    @State private var ai = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if let error = model.error { ErrorBanner(message: error) }
                    if let text { words(text) }
                    else if loading { ProgressView().frame(maxWidth: .infinity).padding(60) }
                    else {
                        Text("We couldn't load this text. You can only agree once you can read it.")
                        Button("Try again") { Task { await load() } }.buttonStyle(.glass)
                    }
                    if let text {
                        Button { Task { await agree(to: text) } } label: {
                            Group { if next == nil { Text("Save choices") } else { Text("Agree and make my film") } }.frame(maxWidth: .infinity).padding(.vertical, 6)
                        }.buttonStyle(.glassProminent).disabled(!people || model.pending)
                    }
                    if next == nil {
                        Button(role: .destructive) { Task { if await model.withdraw() { dismiss() } } } label: { Text("Withdraw consent").frame(maxWidth: .infinity).padding(.vertical, 6) }
                            .buttonStyle(.glass).disabled(model.pending)
                    }
                }.padding(22)
            }
            .navigationTitle(next == nil ? Text("Privacy choices") : Text("Your consent")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(model.pending) } }
            .interactiveDismissDisabled(model.pending)
            .task {
                if !model.needsConsent { model.error = nil }
                await load()
            }
        }
    }

    @ViewBuilder private func words(_ text: ConsentText) -> some View {
        Text(text.title).font(.system(.title2, design: .serif).bold())
        Text(text.intro)
        ForEach(text.sections, id: \.title) { section in
            VStack(alignment: .leading, spacing: 4) {
                Text(section.title).font(.headline)
                Text(section.text).foregroundStyle(.secondary)
            }
        }
        if let url = URL(string: text.policyUrl, relativeTo: model.api.baseURL)?.absoluteURL {
            Button(text.policy) { openURL(url) }
        }
        Toggle(text.people, isOn: $people).padding(16).glassEffect(in: .rect(cornerRadius: 20))
        if let details = text.ai {
            VStack(alignment: .leading, spacing: 10) {
                Text(details.title).font(.headline)
                Toggle(details.label, isOn: $ai)
                Text(details.intro).foregroundStyle(.secondary)
                ForEach(details.uses, id: \.self) { Text(verbatim: "• \($0)").foregroundStyle(.secondary) }
                ForEach(details.details, id: \.self) { Text($0).foregroundStyle(.secondary) }
            }.padding(16).glassEffect(in: .rect(cornerRadius: 20))
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        text = nil
        people = false
        ai = false
        guard let current = try? await model.consentText(), !Task.isCancelled else { return }
        if next == nil, let consent = model.consent(to: current) {
            people = true
            ai = consent.ai
        }
        text = current
    }

    private func agree(to text: ConsentText) async {
        let account = model.api.token
        let agreed = await model.agree(to: text.version, ai: ai && text.ai != nil)
        // Only the member who agreed gets the film.
        if agreed, model.api.token == account { await next?() }
        // The wording changed while it was being read.
        if model.needsConsent { await load() } else if agreed { dismiss() }
    }
}
