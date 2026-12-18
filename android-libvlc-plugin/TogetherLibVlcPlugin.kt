package app.together.vlc

import android.net.Uri
import android.view.SurfaceView
import android.view.ViewGroup
import android.widget.FrameLayout
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer

/**
 * Optional Capacitor Android plugin embedding VideoLAN's official LibVLC
 * (`org.videolan.android:libvlc-all`) directly inside the TOGETHER APK.
 *
 * Why this exists:
 * Standalone "VLC for Android" does not expose desktop VLC's HTTP/RC remote-control API.
 * Embedding LibVLC inside our own Android app grants real programmatic play/pause/seek/time control
 * for MKV/HEVC/AC3 files when needed.
 */
@CapacitorPlugin(name = "TogetherLibVlc")
class TogetherLibVlcPlugin : Plugin() {
    private var libVlc: LibVLC? = null
    private var mediaPlayer: MediaPlayer? = null
    private var videoSurface: SurfaceView? = null

    private fun ensurePlayer() {
        if (libVlc == null) {
            libVlc = LibVLC(context, arrayListOf("--no-drop-late-frames", "--no-skip-frames"))
        }
        if (mediaPlayer == null) {
            val player = MediaPlayer(libVlc)
            player.setEventListener { event ->
                when (event.type) {
                    MediaPlayer.Event.Playing -> emitState("playing")
                    MediaPlayer.Event.Paused -> emitState("paused")
                    MediaPlayer.Event.Stopped, MediaPlayer.Event.EndReached -> emitState("stopped")
                    MediaPlayer.Event.TimeChanged -> {
                        val payload = JSObject().apply {
                            put("positionSec", (player.time.coerceAtLeast(0L)) / 1000.0)
                            put("durationSec", (player.length.coerceAtLeast(0L)) / 1000.0)
                        }
                        notifyListeners("timeChanged", payload)
                    }
                }
            }
            mediaPlayer = player
        }
    }

    private fun emitState(state: String) {
        val player = mediaPlayer ?: return
        val payload = JSObject().apply {
            put("state", state)
            put("positionSec", (player.time.coerceAtLeast(0L)) / 1000.0)
            put("durationSec", (player.length.coerceAtLeast(0L)) / 1000.0)
        }
        notifyListeners("stateChanged", payload)
    }

    @PluginMethod
    fun loadMedia(call: PluginCall) {
        val uriStr = call.getString("uri")
        if (uriStr.isNullOrBlank()) {
            call.reject("Missing media URI")
            return
        }
        activity.runOnUiThread {
            ensurePlayer()
            val player = mediaPlayer ?: return@runOnUiThread
            if (videoSurface == null) {
                val surface = SurfaceView(context)
                val parent = bridge.webView.parent as? ViewGroup
                parent?.addView(
                    surface,
                    0,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )
                player.vlcVout.setVideoView(surface)
                player.vlcVout.attachViews()
                videoSurface = surface
            }

            val media = Media(libVlc, Uri.parse(uriStr))
            media.setHWDecoderEnabled(true, false)
            player.media = media
            media.release()
            call.resolve()
        }
    }

    @PluginMethod
    fun play(call: PluginCall) {
        activity.runOnUiThread {
            mediaPlayer?.play()
            call.resolve()
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        activity.runOnUiThread {
            mediaPlayer?.pause()
            call.resolve()
        }
    }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val sec = call.getDouble("positionSec") ?: 0.0
        activity.runOnUiThread {
            val player = mediaPlayer
            if (player != null) {
                player.time = (sec * 1000.0).toLong().coerceAtLeast(0L)
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        val player = mediaPlayer
        val res = JSObject().apply {
            put("state", if (player?.isPlaying == true) "playing" else "paused")
            put("positionSec", ((player?.time ?: 0L).coerceAtLeast(0L)) / 1000.0)
            put("durationSec", ((player?.length ?: 0L).coerceAtLeast(0L)) / 1000.0)
        }
        call.resolve(res)
    }

    override fun handleOnDestroy() {
        mediaPlayer?.vlcVout?.detachViews()
        mediaPlayer?.release()
        libVlc?.release()
        mediaPlayer = null
        libVlc = null
        super.handleOnDestroy()
    }
}
