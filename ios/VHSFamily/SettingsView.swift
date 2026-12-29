import SwiftUI

struct SettingsView: View {
    @Environment(Session.self) private var session
    @Environment(HolidayDetector.self) private var holidays
    @Environment(\.dismiss) private var dismiss
    @AppStorage("uploadOverCellular") private var cellular = false
    @AppStorage("holidayReminders") private var reminders = false
    @State private var server = ""
    @State private var error: String?
    var body: some View {
        NavigationStack {
            Form {
                if let user = session.user {
                    Section("Your family") {
                        HStack(spacing: 16) {
                            Text(String(user.name.prefix(1))).font(.title2.bold()).frame(width: 52, height: 52).glassEffect(.regular.tint(.brand.opacity(0.3)))
                            VStack(alignment: .leading, spacing: 4) {
                                Text(user.name).font(.headline)
                                if let email = user.email { Text(email).font(.caption).foregroundStyle(.secondary) }
                            }
                        }.padding(.vertical, 6)
                        LabeledContent("Family", value: session.family?.name ?? "")
                        LabeledContent("Plan") { Text(session.family?.plan == "premium" ? String(localized: "Premium") : String(localized: "Free")).foregroundStyle(Color.tape) }
                        NavigationLink {
                            FamilySettingsView()
                        } label: {
                            Label("Family settings", systemImage: "person.3")
                        }
                    }
                }
                Section {
                    Toggle("Upload over cellular", isOn: $cellular)
                    Toggle("Holiday reminders", isOn: $reminders)
                    LabeledContent("Home city", value: holidays.homeName ?? String(localized: "Not set"))
                    Button("Use current location", systemImage: "location") { holidays.requestHome() }.disabled(holidays.locatingHome)
                    if let error = holidays.error { ErrorBanner(message: error) }
                } header: { Text("Make room for memories") } footer: { Text("Cellular changes apply to future uploads. Holiday reminders use visits and significant location changes with Always access, or your Photos locations when it is unavailable.") }
                #if DEBUG
                Section {
                    TextField("Server URL", text: $server).keyboardType(.URL).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Apply server") {
                        guard let url = URL(string: server.trimmingCharacters(in: .whitespacesAndNewlines)),
                              ["https", "http"].contains(url.scheme), url.host != nil, url.user == nil, url.password == nil,
                              url.query == nil, url.fragment == nil, url.path.isEmpty || url.path == "/" else {
                            error = String(localized: "Enter a valid server URL.")
                            return
                        }
                        session.signOut()
                        UserDefaults.standard.set(url.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")), forKey: "serverURL")
                        dismiss()
                    }
                } header: { Text("Development") } footer: { Text("Changing servers signs you out. Simulator: http://localhost:3003") }
                #endif
                if let error { Section { ErrorBanner(message: error) } }
                if session.user != nil {
                    Section { Button("Sign out", role: .destructive) { session.signOut(); dismiss() } }
                }
                Section {
                    VStack(spacing: 6) {
                        Text("VHS FAMILY").font(.system(.caption, design: .monospaced).bold()).tracking(4)
                        Text("Made for the moments that matter.").font(.caption2).foregroundStyle(.secondary)
                    }.frame(maxWidth: .infinity).listRowBackground(Color.clear)
                }
            }.navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                .onAppear { server = session.api.baseURL.absoluteString }
                .onChange(of: reminders) { _, value in Task { await holidays.setReminders(value) } }
        }
    }
}
