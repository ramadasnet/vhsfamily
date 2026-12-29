import SwiftUI

extension Color {
    static let brand = Color(red: 229 / 255, green: 9 / 255, blue: 20 / 255)
    static let tape = Color(red: 0.89, green: 0.86, blue: 0.77)
}

struct CinemaBackground: View {
    var body: some View {
        ZStack {
            Color(red: 0.035, green: 0.035, blue: 0.045)
            RadialGradient(colors: [.brand.opacity(0.19), .clear], center: .topLeading, startRadius: 0, endRadius: 520)
        }.ignoresSafeArea()
    }
}

/// Logo tile and wordmark. `BrandAccent` has light and dark variants in the asset catalog.
struct BrandLogo: View {
    var body: some View {
        HStack(spacing: 14) {
            Image("BrandMark").resizable().frame(width: 52, height: 52)
            HStack(spacing: 0) {
                Text(verbatim: "VHS").foregroundStyle(.primary)
                Text(verbatim: "Family").italic().foregroundStyle(Color("BrandAccent"))
            }.font(.system(size: 38, design: .serif)).tracking(-0.5)
        }.accessibilityElement(children: .ignore).accessibilityLabel("VHS Family")
    }
}

struct TapeArtwork: View {
    var large = false
    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(white: 0.17), Color(white: 0.065)], startPoint: .topLeading, endPoint: .bottomTrailing)
            Canvas { context, size in
                for y in stride(from: 0.0, to: size.height, by: 4) {
                    context.fill(Path(CGRect(x: 0, y: y, width: size.width, height: 1)), with: .color(.white.opacity(0.035)))
                }
            }
            VStack(spacing: 18) {
                HStack {
                    Text("VHS").font(.system(.caption, design: .monospaced).bold()).tracking(3)
                    Spacer()
                    Circle().fill(Color.brand).frame(width: 6, height: 6)
                }
                HStack(spacing: large ? 40 : 22) {
                    ForEach(0..<2) { _ in
                        ZStack {
                            Circle().stroke(.white.opacity(0.13), lineWidth: 8)
                            Circle().stroke(.white.opacity(0.3), style: StrokeStyle(lineWidth: 4, dash: [3, 8])).padding(9)
                            Circle().fill(.black).padding(20)
                        }.frame(width: large ? 82 : 47, height: large ? 82 : 47)
                    }
                }
                Rectangle().fill(Color.tape.opacity(0.8)).frame(height: large ? 26 : 12)
                    .overlay(alignment: .leading) { Rectangle().fill(Color.brand).frame(width: 5) }
            }.padding(large ? 30 : 16)
        }
    }
}

struct AuthenticatedImage: View {
    @Environment(Session.self) private var session
    let path: String?
    @State private var image: UIImage?
    var body: some View {
        GeometryReader { proxy in
            Group {
                if let image { Image(uiImage: image).resizable().scaledToFill() }
                else { TapeArtwork() }
            }
            .frame(width: proxy.size.width, height: proxy.size.height).clipped()
        }
        .task(id: path) {
            image = nil
            guard let path else { return }
            image = try? await session.api.image(path)
        }
    }
}

struct CollectionEmpty: View {
    let title: LocalizedStringKey
    let subtitle: LocalizedStringKey
    var body: some View {
        VStack(spacing: 22) {
            TapeArtwork(large: true).frame(width: 270, height: 200)
                .clipShape(RoundedRectangle(cornerRadius: 22))
                .rotationEffect(.degrees(-5))
                .overlay(alignment: .bottomTrailing) {
                    Image(systemName: "sparkle").font(.title).foregroundStyle(Color.tape)
                }
                .padding(.bottom, 10)
            Text(title).font(.title2.bold())
            Text(subtitle).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: 280)
        }.frame(maxWidth: .infinity).padding(.vertical, 48)
    }
}

struct ErrorBanner: View {
    let message: String
    var body: some View {
        Label(message, systemImage: "exclamationmark.circle")
            .font(.callout).foregroundStyle(.red.opacity(0.9))
            .padding().frame(maxWidth: .infinity, alignment: .leading)
            .background(.red.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))
    }
}
