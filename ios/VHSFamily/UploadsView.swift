import SwiftUI

struct UploadsView: View {
    @Environment(UploadQueue.self) private var uploads
    @Environment(Session.self) private var session
    @State private var settings = false
    private var jobs: [UploadJob] {
        uploads.jobs.filter { $0.userID == session.user?.id && $0.server == session.api.baseURL }.reversed()
    }
    var body: some View {
        NavigationStack {
            ZStack {
                CinemaBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        Label("BRING THE MEMORIES HOME", systemImage: "arrow.up.forward.video")
                            .font(.system(.caption2, design: .monospaced).bold()).tracking(2).foregroundStyle(Color.tape)
                        if let error = uploads.storageError { ErrorBanner(message: error) }
                        if jobs.isEmpty {
                            CollectionEmpty(title: "Ready for your next rewind.", subtitle: "Open an album and add videos from Photos. We will take care of the rest.")
                        }
                        ForEach(jobs) { job in
                            VStack(alignment: .leading, spacing: 18) {
                                HStack(alignment: .top, spacing: 14) {
                                    Image(systemName: job.phase == .done ? "checkmark.seal.fill" : "film")
                                        .font(.title2).foregroundStyle(job.phase == .done ? Color.tape : Color.brand)
                                        .frame(width: 48, height: 48).glassEffect()
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text(job.title).font(.system(.headline, design: .serif)).lineLimit(2)
                                        Text(uploads.status(job)).font(.system(.caption, design: .monospaced)).foregroundStyle(.secondary)
                                    }
                                    Spacer(minLength: 0)
                                    Text(job.progress, format: .percent.precision(.fractionLength(0)))
                                        .font(.system(.caption, design: .monospaced)).foregroundStyle(Color.tape)
                                }
                                ProgressView(value: job.progress).tint(job.phase == .done ? Color.tape : .brand)
                                if let error = job.error { Text(error).font(.callout).foregroundStyle(.red.opacity(0.9)) }
                                if !job.terminal {
                                    GlassEffectContainer {
                                        HStack {
                                            if job.error != nil {
                                                Button("Retry", systemImage: "arrow.clockwise") { uploads.retry(job.id) }.buttonStyle(.glassProminent)
                                            }
                                            if !job.cancelRequested && !job.videoComplete {
                                                Button("Cancel", systemImage: "xmark") { uploads.cancel(job.id) }.buttonStyle(.glass)
                                            }
                                        }
                                    }
                                }
                            }.padding(22).glassEffect(in: .rect(cornerRadius: 24))
                        }
                    }.padding(22)
                }
            }.navigationTitle("Uploads")
                .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Settings", systemImage: "person.crop.circle") { settings = true } } }
                .sheet(isPresented: $settings) { SettingsView() }
        }
    }
}
