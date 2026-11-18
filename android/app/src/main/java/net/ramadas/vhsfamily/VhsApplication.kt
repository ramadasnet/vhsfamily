package net.ramadas.vhsfamily

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import net.ramadas.vhsfamily.data.ApiClient
import net.ramadas.vhsfamily.data.AppSettings
import net.ramadas.vhsfamily.data.Session
import net.ramadas.vhsfamily.data.TokenStore
import net.ramadas.vhsfamily.holiday.HolidayDetector
import net.ramadas.vhsfamily.movie.MovieCreation
import net.ramadas.vhsfamily.upload.UploadQueue

/** Owns the app-wide singletons; WorkManager and notification taps can start the process without an Activity. */
class VhsApplication : Application(), SingletonImageLoader.Factory {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val settings by lazy { AppSettings(this) }
    val tokens by lazy { TokenStore(this) }
    val api by lazy { ApiClient(this, settings) }
    val session by lazy { Session(this) }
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
