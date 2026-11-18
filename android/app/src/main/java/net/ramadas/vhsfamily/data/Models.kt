package net.ramadas.vhsfamily.data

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
    val source: String,
    val recordedAt: Double? = null,
    val uploadedByName: String,
    val createdAt: Double,
    val progress: Progress? = null,
) {
    @Serializable
    data class Progress(val positionSec: Double, val durationSec: Double, val completed: Boolean)
}

@Serializable
data class AlbumDetail(val album: AlbumDTO, val videos: List<VideoDTO>)

@Serializable
data class NewAlbumBody(val name: String, val description: String? = null)
