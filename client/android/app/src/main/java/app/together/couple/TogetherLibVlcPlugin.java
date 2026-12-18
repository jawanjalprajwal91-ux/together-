package app.together.couple;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.Button;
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
    private LinearLayout overlayControls;
    private Button overlayPlayBtn;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private boolean isFullscreen = false;
    private final Runnable hideOverlayTask = () -> {
        if (overlayControls != null && isFullscreen) {
            overlayControls.setVisibility(View.GONE);
        }
    };
    private ParcelFileDescriptor activePfd;
    private boolean layoutAttached = false;
    private long lastTimeEmitMs = 0L;

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getActivity().getResources().getDisplayMetrics()
            )
        );
    }

    private Button makeOverlayButton(String text, int bgColor) {
        Button btn = new Button(getContext());
        btn.setText(text);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        btn.setAllCaps(false);
        btn.setPadding(dp(14), dp(6), dp(14), dp(6));
        btn.setMinHeight(0);
        btn.setMinimumHeight(0);
        btn.setMinWidth(0);
        btn.setMinimumWidth(0);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(bgColor);
        bg.setCornerRadius(dp(16));
        btn.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.setMargins(dp(5), 0, dp(5), 0);
        btn.setLayoutParams(lp);
        return btn;
    }

    private void showOverlayTemporarily() {
        if (overlayControls == null) return;
        uiHandler.removeCallbacks(hideOverlayTask);
        overlayControls.setVisibility(View.VISIBLE);
        if (isFullscreen) {
            uiHandler.postDelayed(hideOverlayTask, 4000L);
        }
    }

    private void seekRelativeMs(long deltaMs) {
        if (mediaPlayer == null) return;
        long nextMs = Math.max(0L, mediaPlayer.getTime() + deltaMs);
        long len = mediaPlayer.getLength();
        if (len > 0) nextMs = Math.min(len, nextMs);
        mediaPlayer.setTime(nextMs);
        emitState(mediaPlayer.isPlaying() ? "playing" : "paused");
    }

    private void applyFullscreenUi(boolean fullscreen) {
        isFullscreen = fullscreen;
        Activity activity = getActivity();
        View webView = bridge.getWebView();
        if (fullscreen) {
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsetsController ctrl = activity.getWindow().getInsetsController();
                if (ctrl != null) {
                    ctrl.hide(WindowInsets.Type.systemBars());
                    ctrl.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    );
                }
            } else {
                activity.getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                );
            }
            webView.setVisibility(View.GONE);
            videoContainer.setLayoutParams(
                new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );
            showOverlayTemporarily();
        } else {
            uiHandler.removeCallbacks(hideOverlayTask);
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsetsController ctrl = activity.getWindow().getInsetsController();
                if (ctrl != null) {
                    ctrl.show(WindowInsets.Type.systemBars());
                }
            } else {
                activity.getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            }
            webView.setVisibility(View.VISIBLE);
            int width = Math.min(
                activity.getResources().getDisplayMetrics().widthPixels,
                activity.getResources().getDisplayMetrics().heightPixels
            );
            int videoHeight = (int) (width * 9.0f / 16.0f);
            videoContainer.setLayoutParams(
                new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, videoHeight)
            );
            if (overlayControls != null) {
                overlayControls.setVisibility(View.GONE);
            }
        }
    }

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

        overlayControls = new LinearLayout(getContext());
        overlayControls.setOrientation(LinearLayout.HORIZONTAL);
        overlayControls.setGravity(Gravity.CENTER_VERTICAL);
        overlayControls.setPadding(dp(10), dp(8), dp(10), dp(8));
        GradientDrawable barBg = new GradientDrawable();
        barBg.setColor(Color.parseColor("#CC140A26"));
        barBg.setCornerRadius(dp(22));
        barBg.setStroke(dp(1), Color.parseColor("#55EC4899"));
        overlayControls.setBackground(barBg);
        overlayControls.setVisibility(View.GONE);

        Button backBtn = makeOverlayButton("-10s", Color.parseColor("#33FFFFFF"));
        backBtn.setOnClickListener(v -> {
            seekRelativeMs(-10000L);
            showOverlayTemporarily();
        });

        overlayPlayBtn = makeOverlayButton("Pause", Color.parseColor("#FFEC4899"));
        overlayPlayBtn.setOnClickListener(v -> {
            if (mediaPlayer != null) {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.pause();
                    setKeepScreenOn(false);
                } else {
                    mediaPlayer.play();
                    setKeepScreenOn(true);
                }
            }
            showOverlayTemporarily();
        });

        Button fwdBtn = makeOverlayButton("+10s", Color.parseColor("#33FFFFFF"));
        fwdBtn.setOnClickListener(v -> {
            seekRelativeMs(10000L);
            showOverlayTemporarily();
        });

        Button exitBtn = makeOverlayButton("Exit Fullscreen", Color.parseColor("#AA6B21A8"));
        exitBtn.setOnClickListener(v -> applyFullscreenUi(false));

        overlayControls.addView(backBtn);
        overlayControls.addView(overlayPlayBtn);
        overlayControls.addView(fwdBtn);
        overlayControls.addView(exitBtn);

        FrameLayout.LayoutParams overlayLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        overlayLp.setMargins(0, 0, 0, dp(22));
        videoContainer.addView(overlayControls, overlayLp);

        View.OnClickListener toggleOverlay = v -> {
            if (isFullscreen) {
                if (overlayControls.getVisibility() == View.VISIBLE) {
                    uiHandler.removeCallbacks(hideOverlayTask);
                    overlayControls.setVisibility(View.GONE);
                } else {
                    showOverlayTemporarily();
                }
            }
        };
        videoLayout.setOnClickListener(toggleOverlay);
        videoContainer.setOnClickListener(toggleOverlay);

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
        if (overlayPlayBtn != null && getActivity() != null) {
            final String label = "playing".equals(state) ? "Pause" : "Play";
            getActivity().runOnUiThread(() -> {
                if (overlayPlayBtn != null) {
                    overlayPlayBtn.setText(label);
                }
            });
        }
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
            applyFullscreenUi(!isFullscreen);
            JSObject res = new JSObject();
            res.put("fullscreen", isFullscreen);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void closePlayer(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (isFullscreen) {
                applyFullscreenUi(false);
            }
            if (mediaPlayer != null) {
                mediaPlayer.stop();
            }
            if (videoContainer != null) {
                videoContainer.setVisibility(View.GONE);
            }
            bridge.getWebView().setVisibility(View.VISIBLE);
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
