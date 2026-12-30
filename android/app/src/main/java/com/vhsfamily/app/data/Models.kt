package com.vhsfamily.app.data

import kotlinx.serialization.Serializable

@Serializable
data class SessionUser(
    val id: String,
    val name: String,
    val email: String? = null,
    val avatarUrl: String? = null,
    val familyId: String,
    val role: String,
    val locale: String? = null,
)

@Serializable
data class FamilyDTO(val id: String, val name: String, val plan: String, val createdAt: Double)

@Serializable
data class PlanLimits(
    val plan: String,
    val maxAlbums: Int? = null,
    val maxVideos: Int? = null,
    val maxVideoBytes: Double = 0.0,
    val includedStorageBytes: Double? = null,
    val includedAiCreations: Int = 0,
    val aiCreationsPeriod: String = "lifetime",
)

@Serializable
data class PlanUsage(
    val albums: Int = 0,
    val videos: Int = 0,
    val storageBytes: Double = 0.0,
    val aiCreations: Int = 0,
)

@Serializable
data class FamilyMemberDTO(
    val id: String,
    val name: String,
    val email: String? = null,
    val avatarUrl: String? = null,
    val role: String,
    val createdAt: Double = 0.0,
)

@Serializable
data class FamilyInviteDTO(
    val id: String,
    val token: String,
    val email: String? = null,
    val url: String,
    val invitedByName: String,
    val expiresAt: Double,
    val acceptedAt: Double? = null,
    val createdAt: Double = 0.0,
    /** When the invitation email was sent; null when only the link exists. */
    val emailedAt: Double? = null,
    /** Only in the answer to a new invite: "sent", "limited", or another reason the email didn't go out. */
    val emailStatus: String? = null,
)

@Serializable
data class FamilyDetailsResponse(
    val family: FamilyDTO,
    val members: List<FamilyMemberDTO> = emptyList(),
    val limits: PlanLimits? = null,
    val usage: PlanUsage? = null,
)

@Serializable
data class UpdateFamilyBody(val name: String)

@Serializable
data class CreateInviteBody(val email: String = "")

@Serializable
data class MeResponse(val user: SessionUser, val family: FamilyDTO)

@Serializable
data class AppTokenResponse(val token: String, val user: SessionUser, val family: FamilyDTO)

@Serializable
data class AlbumDTO(
    val id: String,
    val name: String,
    val description: String? = null,
    val coverUrl: String? = null,
    val coverStatus: String,
    val coverVideoCount: Int,
    val videoCount: Int,
    val createdAt: Double,
    val updatedAt: Double,
)

@Serializable
data class MediaLocation(
    val latitude: Double,
    val longitude: Double,
    val name: String? = null,
    val provider: String? = null,
)

@Serializable
data class VideoDTO(
    val id: String,
    val albumId: String,
    val albumName: String,
    val title: String,
    val description: String? = null,
    val streamUrl: String,
    val thumbnailUrl: String? = null,
    val mimeType: String,
    val sizeBytes: Double,
    val durationSec: Double? = null,
    val width: Int? = null,
    val height: Int? = null,
    val status: String,
    val mediaType: String = "video",
    val source: String,
    val recordedAt: Double? = null,
    val location: MediaLocation? = null,
    val uploadedByName: String,
    val createdAt: Double,
    val progress: Progress? = null,
) {
    val isPhoto: Boolean get() = mediaType == "photo"

    @Serializable
    data class Progress(val positionSec: Double, val durationSec: Double, val completed: Boolean)
}

@Serializable
data class AlbumDetail(
    val album: AlbumDTO,
    val videos: List<VideoDTO>,
    val photos: List<VideoDTO> = emptyList(),
) {
    val allMedia: List<VideoDTO> get() = videos + photos
}

@Serializable
data class NewAlbumBody(val name: String, val description: String? = null)
