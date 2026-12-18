package app.together.couple;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.util.VLCVideoLayout;

import java.util.ArrayList;

/**
 * Embedded LibVLC player plugin for TOGETHER Android APK.
 * Plays local MKV/MP4/HEVC/AC3 videos directly inside the app with full
 * programmatic Play / Pause / Seek / Timestamp sync.
 */
@CapacitorPlugin(name = "TogetherLibVlc")
public class TogetherLibVlcPlugin extends Plugin {
    private LibVLC libVlc;
    private MediaPlayer mediaPlayer;
    private VLCVideoLayout videoLayout;
    private FrameLayout videoContainer;
    private LinearLayout rootColumn;
    private ParcelFileDescriptor activePfd;
    private boolean layoutAttached = false;
    private boolean isFullscreen = false;
    private long lastTimeEmitMs = 0L;

    private void ensureNativeContainer() {
        if (layoutAttached) return;
        View webView = bridge.getWebView();
        ViewGroup parent = (ViewGroup) webView.getParent();
        if (parent == null) return;

        int index = parent.indexOfChild(webView);
        ViewGroup.LayoutParams origParams = webView.getLayoutParams();
        parent.removeView(webView);

        rootColumn = new LinearLayout(getContext());
        rootColumn.setOrientation(LinearLayout.VERTICAL);
        rootColumn.setBackgroundColor(Color.parseColor("#07040F"));

        videoContainer = new FrameLayout(getContext());
        videoContainer.setBackgroundColor(Color.BLACK);
        videoContainer.setVisibility(View.GONE);

        videoLayout = new VLCVideoLayout(getContext());
        videoContainer.addView(
            videoLayout,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );

        int width = getActivity().getResources().getDisplayMetrics().widthPixels;
        int videoHeight = (int) (width * 9.0f / 16.0f);
        rootColumn.addView(videoContainer, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, videoHeight));

        LinearLayout.LayoutParams webParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1.0f
        );
        rootColumn.addView(webView, webParams);
        parent.addView(rootColumn, index, origParams);
        layoutAttached = true;
    }

    private void ensurePlayer() {
        ensureNativeContainer();
        if (libVlc == null) {
            ArrayList<String> options = new ArrayList<>();
            options.add("--no-drop-late-frames");
            options.add("--no-skip-frames");
            libVlc = new LibVLC(getContext(), options);
        }
        if (mediaPlayer == null) {
            mediaPlayer = new MediaPlayer(libVlc);
            mediaPlayer.attachViews(videoLayout, null, false, false);
            mediaPlayer.setEventListener(event -> {
                if (event.type == MediaPlayer.Event.Playing) {
                    emitState("playing");
                } else if (event.type == MediaPlayer.Event.Paused) {
                    emitState("paused");
                } else if (event.type == MediaPlayer.Event.Stopped || event.type == MediaPlayer.Event.EndReached) {
                    emitState("stopped");
                } else if (event.type == MediaPlayer.Event.TimeChanged) {
                    long now = System.currentTimeMillis();
                    if (now - lastTimeEmitMs >= 300) {
                        lastTimeEmitMs = now;
                        emitState(mediaPlayer.isPlaying() ? "playing" : "paused");
                    }
                }
            });
        }
    }

    private void emitState(String state) {
        if (mediaPlayer == null) return;
        JSObject payload = new JSObject();
        payload.put("state", state);
        payload.put("positionSec", Math.max(0L, mediaPlayer.getTime()) / 1000.0);
        payload.put("durationSec", Math.max(0L, mediaPlayer.getLength()) / 1000.0);
        notifyListeners("vlcState", payload);
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return cursor.getString(idx);
            }
        } catch (Exception ignored) {
        }
        return "Android Video";
    }

    private void closePfd() {
        if (activePfd != null) {
            try {
                activePfd.close();
            } catch (Exception ignored) {
            }
            activePfd = null;
        }
    }

    @PluginMethod
    public void pickAndLoadMedia(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("video/*");
        startActivityForResult(call, intent, "onVideoPicked");
    }

    @ActivityCallback
    private void onVideoPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("No video selected");
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("Invalid video URI");
            return;
        }
        String fileName = queryDisplayName(uri);

        getActivity().runOnUiThread(() -> {
            try {
                ensurePlayer();
                videoContainer.setVisibility(View.VISIBLE);
                closePfd();
                activePfd = getContext().getContentResolver().openFileDescriptor(uri, "r");
                if (activePfd == null) {
                    call.reject("Unable to open selected video file");
                    return;
                }
                Media media = new Media(libVlc, activePfd.getFileDescriptor());
                media.setHWDecoderEnabled(true, false);
                mediaPlayer.setMedia(media);
                media.release();
                mediaPlayer.play();
                mediaPlayer.pause();

                JSObject res = new JSObject();
                res.put("title", fileName);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Could not load video in LibVLC: " + ex.getMessage());
            }
        });
    }

    private void setKeepScreenOn(boolean keepOn) {
        getActivity().runOnUiThread(() -> {
            if (keepOn) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (mediaPlayer != null && !mediaPlayer.isPlaying()) {
                mediaPlayer.play();
            }
            setKeepScreenOn(true);
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (mediaPlayer != null && mediaPlayer.isPlaying()) {
                mediaPlayer.pause();
            }
            setKeepScreenOn(false);
            call.resolve();
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        Double pos = call.getDouble("positionSec");
        long targetMs = pos == null ? 0L : Math.max(0L, Math.round(pos * 1000.0));
        getActivity().runOnUiThread(() -> {
            if (mediaPlayer != null) {
                mediaPlayer.setTime(targetMs);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void toggleFullscreen(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            ensureNativeContainer();
            isFullscreen = !isFullscreen;
            View webView = bridge.getWebView();
            if (isFullscreen) {
                webView.setVisibility(View.GONE);
                videoContainer.setLayoutParams(
                    new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                );
            } else {
                webView.setVisibility(View.VISIBLE);
                int width = getActivity().getResources().getDisplayMetrics().widthPixels;
                int videoHeight = (int) (width * 9.0f / 16.0f);
                videoContainer.setLayoutParams(
                    new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, videoHeight)
                );
            }
            JSObject res = new JSObject();
            res.put("fullscreen", isFullscreen);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void closePlayer(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (mediaPlayer != null) {
                mediaPlayer.stop();
            }
            if (videoContainer != null) {
                videoContainer.setVisibility(View.GONE);
            }
            bridge.getWebView().setVisibility(View.VISIBLE);
            isFullscreen = false;
            setKeepScreenOn(false);
            closePfd();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (mediaPlayer != null) {
            mediaPlayer.detachViews();
            mediaPlayer.release();
            mediaPlayer = null;
        }
        if (libVlc != null) {
            libVlc.release();
            libVlc = null;
        }
        closePfd();
        super.handleOnDestroy();
    }
}
