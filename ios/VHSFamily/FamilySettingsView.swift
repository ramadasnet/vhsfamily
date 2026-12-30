import SwiftUI
import UIKit

struct FamilySettingsView: View {
    @Environment(Session.self) private var session
    @State private var details: FamilyDetailsResponse?
    @State private var invites: [FamilyInviteDTO] = []
    @State private var loading = true
    @State private var error: String?
    @State private var nameInput = ""
    @State private var savingName = false
    @State private var savedName = false
    @State private var inviteEmail = ""
    @State private var creatingInvite = false
    /// The last invite created with an email address, to tell whether that email went out.
    @State private var emailedInvite: FamilyInviteDTO?
    @State private var copiedInviteID: String?
    @State private var busyInviteID: String?
    @State private var busyMemberID: String?
    @State private var pendingRemoval: FamilyMemberDTO?

    private var isOwner: Bool {
        if let userID = session.user?.id, let details {
            return details.members.contains { $0.id == userID && $0.role == "owner" }
        }
        return session.user?.role == "owner"
    }

    private var inviteButtonTitle: String {
        if inviteEmail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return creatingInvite ? String(localized: "Creating…") : String(localized: "Create invite link")
        }
        return creatingInvite ? String(localized: "Sending…") : String(localized: "Send invitation")
    }

    private func inviteDetail(_ invite: FamilyInviteDTO, expiry: String) -> String {
        let expires = String(localized: "Expires \(expiry)")
        guard let email = invite.email else { return expires }
        let recipient = invite.emailedAt != nil ? String(localized: "Emailed to \(email)") : String(localized: "For \(email) (not emailed)")
        return "\(recipient) · \(expires)"
    }

    var body: some View {
        Form {
            if let error {
                Section {
                    ErrorBanner(message: error)
                    if details == nil {
                        Button("Try again") { Task { await load() } }
                    }
                }
            }
            if loading && details == nil {
                Section {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                }
            } else if let details {
                Section("Family name") {
                    if isOwner {
                        TextField("Family name", text: $nameInput)
                            .onChange(of: nameInput) { _, value in
                                nameInput = String(value.prefix(60))
                                if value.trimmingCharacters(in: .whitespacesAndNewlines) != details.family.name {
                                    savedName = false
                                }
                            }
                        HStack {
                            Button(savingName ? String(localized: "Saving…") : String(localized: "Save")) {
                                Task { await saveName() }
                            }
                            .disabled(savingName || nameInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || nameInput.trimmingCharacters(in: .whitespacesAndNewlines) == details.family.name)
                            if savedName {
                                Spacer()
                                Label("Saved", systemImage: "checkmark.circle").font(.caption).foregroundStyle(Color.tape)
                            }
                        }
                    } else {
                        Text(details.family.name).font(.headline)
                        Text("Only the family owner can rename the family.").font(.caption).foregroundStyle(.secondary)
                    }
                }

                Section("Usage") {
                    LabeledContent("Plan") {
                        Text(details.family.plan == "premium" ? String(localized: "Premium") : String(localized: "Free"))
                            .foregroundStyle(Color.tape)
                    }
                    LabeledContent("Albums", value: "\(details.usage.albums)")
                    LabeledContent("Videos", value: "\(details.usage.videos)")
                    LabeledContent("Storage", value: ByteCountFormatter.string(fromByteCount: Int64(details.usage.storageBytes), countStyle: .file))
                }

                Section("Members") {
                    ForEach(details.members) { member in
                        let isSelf = member.id == session.user?.id
                        HStack(spacing: 12) {
                            Text(String(member.name.prefix(1)).uppercased())
                                .font(.subheadline.bold())
                                .frame(width: 36, height: 36)
                                .background(Color.brand.opacity(0.25), in: Circle())
                            VStack(alignment: .leading, spacing: 2) {
                                Text(isSelf ? String(localized: "\(member.name) (you)") : member.name)
                                    .font(.subheadline.weight(.semibold))
                                Text(member.email ?? String(localized: "No email"))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 0)
                            Text(member.role == "owner" ? String(localized: "Owner") : String(localized: "Member"))
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(Color.tape)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 6))
                            if isOwner && !isSelf {
                                Button(role: .destructive) { pendingRemoval = member } label: {
                                    Image(systemName: "trash")
                                }
                                .buttonStyle(.borderless)
                                .disabled(busyMemberID == member.id)
                                .accessibilityLabel(Text("Remove \(member.name)"))
                            }
                        }
                    }
                }

                Section {
                    Text("Enter an email to send an invitation to \(details.family.name), or leave it empty to create a link you can share.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    TextField("Email (optional)", text: $inviteEmail)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button {
                        Task { await createInvite() }
                    } label: {
                        Label(inviteButtonTitle, systemImage: "person.badge.plus")
                    }
                    .disabled(creatingInvite)
                    if let invite = emailedInvite, let email = invite.email {
                        switch invite.emailStatus {
                        case "sent":
                            Label("Invitation sent to \(email). If it doesn't show up in a few minutes, check the spam folder or share the link below.", systemImage: "checkmark.circle")
                                .font(.caption)
                                .foregroundStyle(Color.tape)
                        case "limited":
                            ErrorBanner(message: String(localized: "The invitation was not emailed to \(email): too many invitations were sent recently. Share the link below instead."))
                        default:
                            ErrorBanner(message: String(localized: "The invitation was not emailed to \(email). Share the link below instead."))
                        }
                    }
                    ForEach(invites) { invite in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(invite.url)
                                .font(.system(.caption, design: .monospaced))
                                .lineLimit(1)
                                .truncationMode(.middle)
                            let expiry = Date(timeIntervalSince1970: invite.expiresAt / 1000).formatted(date: .abbreviated, time: .omitted)
                            Text(inviteDetail(invite, expiry: expiry))
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            HStack(spacing: 12) {
                                Button {
                                    UIPasteboard.general.string = invite.url
                                    copiedInviteID = invite.id
                                } label: {
                                    Label(copiedInviteID == invite.id ? String(localized: "Copied") : String(localized: "Copy"), systemImage: "doc.on.doc")
                                        .font(.caption)
                                }
                                .buttonStyle(.bordered)
                                if let shareURL = URL(string: invite.url) {
                                    ShareLink(item: shareURL, subject: Text("Join \(details.family.name) on VHS Family")) {
                                        Label("Share", systemImage: "square.and.arrow.up").font(.caption)
                                    }
                                    .buttonStyle(.bordered)
                                }
                                Spacer(minLength: 0)
                                Button("Revoke", role: .destructive) {
                                    Task { await revokeInvite(invite) }
                                }
                                .font(.caption)
                                .buttonStyle(.borderless)
                                .disabled(busyInviteID == invite.id)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                } header: { Text("Invites") }
            }
        }
        .navigationTitle("Family settings")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .alert("Remove member", isPresented: Binding(get: { pendingRemoval != nil }, set: { if !$0 { pendingRemoval = nil } }), presenting: pendingRemoval) { member in
            Button("Remove", role: .destructive) { Task { await removeMember(member) } }
            Button("Cancel", role: .cancel) {}
        } message: { member in
            Text("Remove \(member.name) from this family? Videos and photos they uploaded will stay with the family.")
        }
    }

    private func load() async {
        error = nil
        if details == nil { loading = true }
        defer { loading = false }
        do {
            async let familyReq: FamilyDetailsResponse = session.api.request("/api/family")
            async let invitesReq: [FamilyInviteDTO] = session.api.request("/api/family/invites")
            let (loadedDetails, loadedInvites) = try await (familyReq, invitesReq)
            details = loadedDetails
            invites = loadedInvites
            nameInput = loadedDetails.family.name
            session.updateFamily(loadedDetails.family)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func saveName() async {
        let trimmed = nameInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        savingName = true
        error = nil
        defer { savingName = false }
        do {
            struct Body: Encodable { let name: String }
            let updated: FamilyDTO = try await session.api.request("/api/family", method: "PATCH", body: JSONEncoder().encode(Body(name: trimmed)))
            session.updateFamily(updated)
            if let current = details {
                details = FamilyDetailsResponse(family: updated, members: current.members, limits: current.limits, usage: current.usage)
            }
            nameInput = updated.name
            savedName = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func createInvite() async {
        creatingInvite = true
        emailedInvite = nil
        error = nil
        defer { creatingInvite = false }
        do {
            struct Body: Encodable { let email: String }
            let invite: FamilyInviteDTO = try await session.api.request(
                "/api/family/invites",
                method: "POST",
                body: JSONEncoder().encode(Body(email: inviteEmail.trimmingCharacters(in: .whitespacesAndNewlines)))
            )
            inviteEmail = ""
            invites.insert(invite, at: 0)
            emailedInvite = invite.email == nil ? nil : invite
            if invite.emailStatus != "sent" {
                UIPasteboard.general.string = invite.url
                copiedInviteID = invite.id
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func revokeInvite(_ invite: FamilyInviteDTO) async {
        busyInviteID = invite.id
        error = nil
        defer { busyInviteID = nil }
        do {
            try await session.api.send("/api/family/invites/\(invite.id)", method: "DELETE")
            invites.removeAll { $0.id == invite.id }
            if emailedInvite?.id == invite.id { emailedInvite = nil }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func removeMember(_ member: FamilyMemberDTO) async {
        busyMemberID = member.id
        error = nil
        defer { busyMemberID = nil }
        do {
            try await session.api.send("/api/family/members/\(member.id)", method: "DELETE")
            if let current = details {
                details = FamilyDetailsResponse(
                    family: current.family,
                    members: current.members.filter { $0.id != member.id },
                    limits: current.limits,
                    usage: current.usage
                )
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
