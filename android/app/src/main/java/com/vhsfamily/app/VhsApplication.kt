package com.vhsfamily.app

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import com.vhsfamily.app.data.AlbumMediaStore
import com.vhsfamily.app.data.ApiClient
import com.vhsfamily.app.data.AppSettings
import com.vhsfamily.app.data.Session
import com.vhsfamily.app.data.TokenStore
import com.vhsfamily.app.holiday.HolidayDetector
import com.vhsfamily.app.movie.MovieCreation
import com.vhsfamily.app.upload.UploadQueue

/** Owns the app-wide singletons; WorkManager and notification taps can start the process without an Activity. */
class VhsApplication : Application(), SingletonImageLoader.Factory {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val settings by lazy { AppSettings(this) }
    val tokens by lazy { TokenStore(this) }
    val api by lazy { ApiClient(this, settings) }
    val session by lazy { Session(this) }
    val albumMedia by lazy { AlbumMediaStore(this, api) }
    val uploads by lazy { UploadQueue(this) }
    val holidays by lazy { HolidayDetector(this) }
    val movies by lazy { MovieCreation(this) }

    override fun onCreate() {
        super.onCreate()
        instance = this
        scope.launch {
            session.restore()
            uploads.recover()
        }
    }

    /** Covers and thumbnails are served from /media with the bearer token. */
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context).components { add(OkHttpNetworkFetcherFactory(callFactory = { api.authorizedHttp })) }.build()

    companion object {
        lateinit var instance: VhsApplication
            private set
    }
}
