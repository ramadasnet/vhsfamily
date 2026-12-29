import SwiftUI

struct UploadStatusBanner: View {
    let jobs: [UploadJob]
    let storageError: String?
    let onTap: () -> Void

    private var active: [UploadJob] { jobs.filter { !$0.terminal && $0.error == nil } }
    private var failed: [UploadJob] { jobs.filter { !$0.terminal && $0.error != nil } }
    private var averageProgress: Double {
        guard !active.isEmpty else { return 0 }
        return active.reduce(0) { $0 + $1.progress } / Double(active.count)
    }

    var body: some View {
        if !active.isEmpty || !failed.isEmpty || storageError != nil {
            let hasFailure = !failed.isEmpty || storageError != nil
            Button(action: onTap) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 10) {
                        Image(systemName: hasFailure && active.isEmpty ? "exclamationmark.circle" : "arrow.up.circle")
                            .foregroundStyle(hasFailure && active.isEmpty ? Color.red : Color.tape)
                        VStack(alignment: .leading, spacing: 2) {
                            if !active.isEmpty {
                                Text("Uploading \(active.count) items…").font(.subheadline.weight(.semibold))
                            } else if !failed.isEmpty {
                                Text("\(failed.count) uploads failed").font(.subheadline.weight(.semibold))
                            } else if let storageError {
                                Text(storageError).font(.subheadline.weight(.semibold))
                            }
                            if !active.isEmpty && !failed.isEmpty {
                                Text("\(failed.count) uploads failed").font(.caption).foregroundStyle(.red.opacity(0.9))
                            } else {
                                Text("Tap to view or manage uploads").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Spacer(minLength: 0)
                        if !active.isEmpty {
                            Text(averageProgress, format: .percent.precision(.fractionLength(0)))
                                .font(.system(.caption, design: .monospaced))
                                .foregroundStyle(Color.tape)
                        }
                    }
                    if !active.isEmpty {
                        ProgressView(value: averageProgress).tint(Color.brand)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassEffect(in: .rect(cornerRadius: 18))
            }
            .buttonStyle(.plain)
        }
    }
}

struct UploadsView: View {
    @Environment(UploadQueue.self) private var uploads
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    private var jobs: [UploadJob] {
        uploads.jobs.filter { $0.userID == session.user?.id && $0.server == session.api.baseURL }.reversed()
    }
    var body: some View {
        NavigationStack {
            ZStack {
                CinemaBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        if let error = uploads.storageError { ErrorBanner(message: error) }
                        if jobs.isEmpty {
                            CollectionEmpty(title: "Ready for your next rewind.", subtitle: "Open an album and add photos or videos from Photos. We will take care of the rest.")
                        }
                        ForEach(jobs) { job in
                            let isPhoto = job.metadata?.mediaType == "photo"
                            VStack(alignment: .leading, spacing: 16) {
                                HStack(alignment: .top, spacing: 14) {
                                    Image(systemName: job.phase == .done ? "checkmark.seal.fill" : (isPhoto ? "photo" : "film"))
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
                            }.padding(20).glassEffect(in: .rect(cornerRadius: 22))
                        }
                    }.padding(22)
                }
            }
            .navigationTitle("Uploads")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if jobs.contains(where: \.terminal) {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Clear") { uploads.clearFinished() }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }
}
