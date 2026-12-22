package app.together.couple;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.AssetFileDescriptor;
import android.content.res.ColorStateList;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.text.TextUtils;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResult;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.interfaces.IVLCVout;

import java.io.BufferedReader;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Embedded LibVLC TextureView player plugin for TOGETHER Android APK.
 * Uses TextureView (instead of SurfaceView) so WebView/Window layers never cover video frames black.
 * Supports both local phone videos (MKV/MP4/HEVC) and direct video URLs in horizontal fullscreen
 * with live floating Chat pop-up and Mic controls.
 */
@CapacitorPlugin(name = "TogetherLibVlc")
public class TogetherLibVlcPlugin extends Plugin {
    private LibVLC libVlc;
    private MediaPlayer mediaPlayer;
    private TextureView videoTextureView;
    private FrameLayout videoContainer;
    private LinearLayout rootColumn;

    // Overlay views inside videoContainer
    private TextView loadingBadge;
    private LinearLayout bottomOverlayBar;
    private LinearLayout topRightPills;
    private LinearLayout chatPopupCard;
    private LinearLayout chatMessagesList;
    private ScrollView chatScrollView;
    private EditText chatInput;
    private TextView chatToastBanner;

    private Button overlayPlayBtn;
    private Button micPillBtn;
    private Button micOffBtn;
    private Button chatPillBtn;
    private SeekBar timelineSeekBar;
    private TextView timeCurrentLabel;
    private TextView timeTotalLabel;
    private boolean isSeekingTimeline = false;

    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private boolean isFullscreen = false;
    private boolean chatPopupOpen = false;
    private boolean hasRenderedVout = false;
    private boolean triedSoftwareFallback = false;
    private boolean currentUseHw = true;
    private String lastSeenToastMsgId = "";

    private boolean surfaceReady = false;
    private boolean pendingStart = false;
    private int surfaceW = 0;
    private int surfaceH = 0;

    private int vidW = 0;
    private int vidH = 0;
    private int vidVisW = 0;
    private int vidVisH = 0;
    private int vidSarNum = 1;
    private int vidSarDen = 1;

    private Uri activeUri;
    private String activeUrl;
    private AssetFileDescriptor activeAfd;
    private ParcelFileDescriptor activePfd;
    private boolean layoutAttached = false;
    private long lastTimeEmitMs = 0L;

    // Host chunk reading (independent positional FileChannel) & Partner 127.0.0.1 HTTP Range proxy
    private final Object chunkReadLock = new Object();
    private Uri chunkReadUri;
    private ParcelFileDescriptor chunkReadPfd;
    private FileInputStream chunkReadFis;
    private FileChannel chunkReadChannel;
    private final ExecutorService chunkExecutor = Executors.newFixedThreadPool(2);
    private final ExecutorService httpExecutor = Executors.newCachedThreadPool();

    private ServerSocket loopbackServerSocket;
    private volatile int loopbackPort = 0;
    private volatile String remoteStreamId = null;
    private volatile long remoteFileSize = 0L;
    private volatile String remoteMimeType = "video/mp4";
    private final ConcurrentHashMap<String, CompletableFuture<byte[]>> pendingStreamChunks = new ConcurrentHashMap<>();

    private final Runnable hideOverlayTask = () -> {
        if (!isFullscreen || chatPopupOpen || isSeekingTimeline) return;
        if (chatInput != null && chatInput.hasFocus()) return;
        if (bottomOverlayBar != null) bottomOverlayBar.setVisibility(View.GONE);
        if (topRightPills != null) topRightPills.setVisibility(View.GONE);
    };

    private final Runnable hideToastTask = () -> {
        if (chatToastBanner != null) chatToastBanner.setVisibility(View.GONE);
    };

    private final Runnable voutFallbackTask = () -> {
        if (mediaPlayer != null && !hasRenderedVout && currentUseHw && !triedSoftwareFallback
            && (activeUri != null || activeUrl != null)) {
            triedSoftwareFallback = true;
            uiHandler.post(() -> startMediaNow(false));
        }
    };

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getActivity().getResources().getDisplayMetrics()
            )
        );
    }

    private GradientDrawable roundedBg(int fillColor, int cornerDp, int strokeColor) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(fillColor);
        bg.setCornerRadius(dp(cornerDp));
        if (strokeColor != 0) {
            bg.setStroke(dp(1), strokeColor);
        }
        return bg;
    }

    private Button makePillButton(String text, int bgColor, int strokeColor) {
        Button btn = new Button(getContext());
        btn.setText(text);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        btn.setAllCaps(false);
        btn.setPadding(dp(12), dp(6), dp(12), dp(6));
        btn.setMinHeight(0);
        btn.setMinimumHeight(0);
        btn.setMinWidth(0);
        btn.setMinimumWidth(0);
        btn.setBackground(roundedBg(bgColor, 16, strokeColor));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.setMargins(dp(4), 0, dp(4), 0);
        btn.setLayoutParams(lp);
        return btn;
    }

    private void emitUiAction(String action, String body) {
        JSObject payload = new JSObject();
        payload.put("action", action);
        if (body != null) payload.put("body", body);
        notifyListeners("vlcUiAction", payload);
    }

    private void showOverlayTemporarily() {
        uiHandler.removeCallbacks(hideOverlayTask);
        if (bottomOverlayBar != null) bottomOverlayBar.setVisibility(View.VISIBLE);
        if (topRightPills != null) topRightPills.setVisibility(View.VISIBLE);
        if (isFullscreen && !chatPopupOpen && !isSeekingTimeline) {
            uiHandler.postDelayed(hideOverlayTask, 4500L);
        }
    }

    private void setChatPopupVisible(boolean open) {
        chatPopupOpen = open && isFullscreen;
        if (chatPopupCard != null) {
            chatPopupCard.setVisibility(chatPopupOpen ? View.VISIBLE : View.GONE);
        }
        if (chatPopupOpen) {
            uiHandler.removeCallbacks(hideOverlayTask);
            if (bottomOverlayBar != null) bottomOverlayBar.setVisibility(View.VISIBLE);
            if (topRightPills != null) topRightPills.setVisibility(View.VISIBLE);
            if (chatToastBanner != null) chatToastBanner.setVisibility(View.GONE);
            emitUiAction("markChatRead", null);
            if (chatScrollView != null) {
                chatScrollView.post(() -> chatScrollView.fullScroll(View.FOCUS_DOWN));
            }
        } else {
            hideKeyboard();
            if (isFullscreen) {
                showOverlayTemporarily();
            }
        }
    }

    private void hideKeyboard() {
        if (chatInput != null) {
            chatInput.clearFocus();
            InputMethodManager imm = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.hideSoftInputFromWindow(chatInput.getWindowToken(), 0);
            }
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

    private void applyVideoAspectLayout() {
        if (videoContainer == null || videoTextureView == null) return;
        int cw = videoContainer.getWidth();
        int ch = videoContainer.getHeight();
        if (cw <= 0 || ch <= 0) return;

        int targetW = cw;
        int targetH = ch;

        if (vidVisW > 0 && vidVisH > 0) {
            double dar;
            if (vidSarNum == vidSarDen || vidSarDen <= 0) {
                dar = (double) vidVisW / (double) vidVisH;
            } else {
                double vw = vidVisW * (double) vidSarNum / (double) vidSarDen;
                dar = vw / (double) vidVisH;
            }
            double car = (double) cw / (double) ch;
            if (car < dar) {
                targetW = cw;
                targetH = Math.max(1, (int) Math.round(cw / dar));
            } else {
                targetH = ch;
                targetW = Math.max(1, (int) Math.round(ch * dar));
            }
        }

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(targetW, targetH, Gravity.CENTER);
        videoTextureView.setLayoutParams(lp);
        if (mediaPlayer != null && mediaPlayer.getVLCVout().areViewsAttached()) {
            mediaPlayer.getVLCVout().setWindowSize(targetW, targetH);
        }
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
            if (rootColumn != null) rootColumn.setPadding(0, 0, 0, 0);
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
            setChatPopupVisible(false);
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsetsController ctrl = activity.getWindow().getInsetsController();
                if (ctrl != null) {
                    ctrl.show(WindowInsets.Type.systemBars());
                }
            } else {
                activity.getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            }
            webView.setVisibility(View.VISIBLE);
            if (rootColumn != null) ViewCompat.requestApplyInsets(rootColumn);
            int width = Math.min(
                activity.getResources().getDisplayMetrics().widthPixels,
                activity.getResources().getDisplayMetrics().heightPixels
            );
            int videoHeight = (int) (width * 9.0f / 16.0f);
            videoContainer.setLayoutParams(
                new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, videoHeight)
            );
            if (bottomOverlayBar != null) bottomOverlayBar.setVisibility(View.GONE);
            if (topRightPills != null) topRightPills.setVisibility(View.GONE);
            if (chatToastBanner != null) chatToastBanner.setVisibility(View.GONE);
        }
        emitUiAction("fullscreenChanged", fullscreen ? "true" : "false");
        videoContainer.post(this::applyVideoAspectLayout);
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

        ViewCompat.setOnApplyWindowInsetsListener(rootColumn, (v, insets) -> {
            if (isFullscreen) {
                v.setPadding(0, 0, 0, 0);
            } else {
                Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });

        videoContainer = new FrameLayout(getContext());
        videoContainer.setBackgroundColor(Color.BLACK);
        videoContainer.setVisibility(View.GONE);
        videoContainer.addOnLayoutChangeListener((v, left, top, right, bottom, oldL, oldT, oldR, oldB) -> {
            if ((right - left) != (oldR - oldL) || (bottom - top) != (oldB - oldT)) {
                videoContainer.post(this::applyVideoAspectLayout);
            }
        });

        videoTextureView = new TextureView(getContext());
        videoTextureView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override
            public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) {
                surfaceReady = true;
                surfaceW = width;
                surfaceH = height;
                if (pendingStart) {
                    pendingStart = false;
                    startMediaNow(true);
                } else if (mediaPlayer != null) {
                    attachVout();
                    applyVideoAspectLayout();
                }
            }

            @Override
            public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) {
                surfaceW = width;
                surfaceH = height;
                if (mediaPlayer != null && mediaPlayer.getVLCVout().areViewsAttached()) {
                    mediaPlayer.getVLCVout().setWindowSize(width, height);
                }
            }

            @Override
            public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
                surfaceReady = false;
                if (mediaPlayer != null && mediaPlayer.getVLCVout().areViewsAttached()) {
                    mediaPlayer.getVLCVout().detachViews();
                }
                return true;
            }

            @Override
            public void onSurfaceTextureUpdated(SurfaceTexture surface) {
                if (!hasRenderedVout) {
                    hasRenderedVout = true;
                    uiHandler.removeCallbacks(voutFallbackTask);
                    if (loadingBadge != null) loadingBadge.setVisibility(View.GONE);
                }
            }
        });

        videoContainer.addView(
            videoTextureView,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
            )
        );

        // Centered loading indicator until first rendered video frame arrives
        loadingBadge = new TextView(getContext());
        loadingBadge.setText("Loading video...");
        loadingBadge.setTextColor(Color.WHITE);
        loadingBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        loadingBadge.setPadding(dp(14), dp(8), dp(14), dp(8));
        loadingBadge.setBackground(roundedBg(Color.parseColor("#CC140A26"), 16, Color.parseColor("#66EC4899")));
        loadingBadge.setVisibility(View.GONE);
        videoContainer.addView(
            loadingBadge,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )
        );

        // Top-right Fullscreen Mic + Chat pills
        topRightPills = new LinearLayout(getContext());
        topRightPills.setOrientation(LinearLayout.HORIZONTAL);
        topRightPills.setGravity(Gravity.CENTER_VERTICAL);
        topRightPills.setVisibility(View.GONE);

        micPillBtn = makePillButton("Mic Off", Color.parseColor("#CC1E1038"), Color.parseColor("#66FFFFFF"));
        micPillBtn.setOnClickListener(v -> {
            emitUiAction("toggleMic", null);
            showOverlayTemporarily();
        });

        micOffBtn = makePillButton("Mic X", Color.parseColor("#CC9F1239"), Color.parseColor("#66FB7185"));
        micOffBtn.setVisibility(View.GONE);
        micOffBtn.setOnClickListener(v -> {
            emitUiAction("turnMicOff", null);
            showOverlayTemporarily();
        });

        chatPillBtn = makePillButton("Chat", Color.parseColor("#CC6B21A8"), Color.parseColor("#88F472B6"));
        chatPillBtn.setOnClickListener(v -> setChatPopupVisible(!chatPopupOpen));

        topRightPills.addView(micPillBtn);
        topRightPills.addView(micOffBtn);
        topRightPills.addView(chatPillBtn);

        FrameLayout.LayoutParams topRightLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.END
        );
        topRightLp.setMargins(0, dp(14), dp(16), 0);
        videoContainer.addView(topRightPills, topRightLp);

        // Incoming chat mini toast when chat popup is minimized
        chatToastBanner = new TextView(getContext());
        chatToastBanner.setTextColor(Color.WHITE);
        chatToastBanner.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        chatToastBanner.setMaxLines(2);
        chatToastBanner.setEllipsize(TextUtils.TruncateAt.END);
        chatToastBanner.setPadding(dp(12), dp(8), dp(12), dp(8));
        chatToastBanner.setBackground(roundedBg(Color.parseColor("#DD1B0B36"), 14, Color.parseColor("#AAEC4899")));
        chatToastBanner.setVisibility(View.GONE);
        chatToastBanner.setOnClickListener(v -> setChatPopupVisible(true));
        FrameLayout.LayoutParams toastLp = new FrameLayout.LayoutParams(
            dp(260),
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.END
        );
        toastLp.setMargins(0, dp(56), dp(16), 0);
        videoContainer.addView(chatToastBanner, toastLp);

        // Compact Floating Chat Pop-up Card in Fullscreen
        chatPopupCard = new LinearLayout(getContext());
        chatPopupCard.setOrientation(LinearLayout.VERTICAL);
        chatPopupCard.setPadding(dp(10), dp(10), dp(10), dp(10));
        chatPopupCard.setBackground(roundedBg(Color.parseColor("#E6120724"), 18, Color.parseColor("#88F472B6")));
        chatPopupCard.setVisibility(View.GONE);
        chatPopupCard.setClickable(true);

        LinearLayout chatHeader = new LinearLayout(getContext());
        chatHeader.setOrientation(LinearLayout.HORIZONTAL);
        chatHeader.setGravity(Gravity.CENTER_VERTICAL);
        TextView chatTitle = new TextView(getContext());
        chatTitle.setText("Live Couple Chat");
        chatTitle.setTextColor(Color.parseColor("#FBCFE8"));
        chatTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        chatTitle.setTypeface(null, Typeface.BOLD);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f);
        chatHeader.addView(chatTitle, titleLp);
        Button closeChatBtn = makePillButton("Hide", Color.parseColor("#33FFFFFF"), 0);
        closeChatBtn.setOnClickListener(v -> setChatPopupVisible(false));
        chatHeader.addView(closeChatBtn);
        chatPopupCard.addView(chatHeader);

        chatScrollView = new ScrollView(getContext());
        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(118)
        );
        scrollLp.setMargins(0, dp(6), 0, dp(6));
        chatMessagesList = new LinearLayout(getContext());
        chatMessagesList.setOrientation(LinearLayout.VERTICAL);
        chatScrollView.addView(chatMessagesList);
        chatPopupCard.addView(chatScrollView, scrollLp);

        LinearLayout emojiRow = new LinearLayout(getContext());
        emojiRow.setOrientation(LinearLayout.HORIZONTAL);
        String[] quickEmojis = new String[]{"\u2764\uFE0F", "\uD83D\uDE02", "\uD83E\uDD70", "\uD83C\uDF7F", "\uD83C\uDF19"};
        for (String em : quickEmojis) {
            Button eb = makePillButton(em, Color.parseColor("#22FFFFFF"), 0);
            eb.setPadding(dp(8), dp(3), dp(8), dp(3));
            eb.setOnClickListener(v -> emitUiAction("sendChat", em));
            emojiRow.addView(eb);
        }
        chatPopupCard.addView(emojiRow);

        LinearLayout inputRow = new LinearLayout(getContext());
        inputRow.setOrientation(LinearLayout.HORIZONTAL);
        inputRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams inputRowLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        inputRowLp.setMargins(0, dp(6), 0, 0);

        chatInput = new EditText(getContext());
        chatInput.setHint("Type message...");
        chatInput.setHintTextColor(Color.parseColor("#94A3B8"));
        chatInput.setTextColor(Color.WHITE);
        chatInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        chatInput.setSingleLine(true);
        chatInput.setImeOptions(EditorInfo.IME_ACTION_SEND | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        chatInput.setPadding(dp(10), dp(6), dp(10), dp(6));
        chatInput.setBackground(roundedBg(Color.parseColor("#26FFFFFF"), 12, Color.parseColor("#44F472B6")));
        chatInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_SEND) {
                sendCurrentChatInput();
                return true;
            }
            return false;
        });

        Button sendBtn = makePillButton("Send", Color.parseColor("#FFEC4899"), 0);
        sendBtn.setOnClickListener(v -> sendCurrentChatInput());

        inputRow.addView(chatInput, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f));
        inputRow.addView(sendBtn);
        chatPopupCard.addView(inputRow, inputRowLp);

        FrameLayout.LayoutParams chatPopupLp = new FrameLayout.LayoutParams(
            dp(295),
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.END
        );
        chatPopupLp.setMargins(0, dp(54), dp(16), 0);
        videoContainer.addView(chatPopupCard, chatPopupLp);

        // Bottom Fullscreen Playback Deck (Timeline Scrubber + Controls)
        bottomOverlayBar = new LinearLayout(getContext());
        bottomOverlayBar.setOrientation(LinearLayout.VERTICAL);
        bottomOverlayBar.setGravity(Gravity.CENTER_HORIZONTAL);
        bottomOverlayBar.setPadding(dp(14), dp(10), dp(14), dp(10));
        bottomOverlayBar.setBackground(roundedBg(Color.parseColor("#CC140A26"), 20, Color.parseColor("#55EC4899")));
        bottomOverlayBar.setClickable(true);
        bottomOverlayBar.setVisibility(View.GONE);

        // Timeline row: current time + SeekBar + total duration
        LinearLayout timelineRow = new LinearLayout(getContext());
        timelineRow.setOrientation(LinearLayout.HORIZONTAL);
        timelineRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams timelineRowLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        timelineRowLp.setMargins(0, 0, 0, dp(6));

        timeCurrentLabel = new TextView(getContext());
        timeCurrentLabel.setText("00:00");
        timeCurrentLabel.setTextColor(Color.WHITE);
        timeCurrentLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        timeCurrentLabel.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);

        timeTotalLabel = new TextView(getContext());
        timeTotalLabel.setText("00:00");
        timeTotalLabel.setTextColor(Color.parseColor("#CBD5E1"));
        timeTotalLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        timeTotalLabel.setTypeface(Typeface.MONOSPACE);

        timelineSeekBar = new SeekBar(getContext());
        timelineSeekBar.setMax(1000);
        timelineSeekBar.setProgress(0);
        timelineSeekBar.setProgressTintList(ColorStateList.valueOf(Color.parseColor("#EC4899")));
        timelineSeekBar.setThumbTintList(ColorStateList.valueOf(Color.parseColor("#F9A8D4")));
        timelineSeekBar.setProgressBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#44FFFFFF")));
        timelineSeekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                if (!fromUser || mediaPlayer == null) return;
                long dur = Math.max(0L, mediaPlayer.getLength());
                long targetMs = Math.round((progress / 1000.0) * dur);
                if (timeCurrentLabel != null) {
                    timeCurrentLabel.setText(formatClockMs(targetMs));
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar seekBar) {
                isSeekingTimeline = true;
                uiHandler.removeCallbacks(hideOverlayTask);
            }

            @Override
            public void onStopTrackingTouch(SeekBar seekBar) {
                isSeekingTimeline = false;
                if (mediaPlayer != null) {
                    long dur = Math.max(0L, mediaPlayer.getLength());
                    long targetMs = Math.round((seekBar.getProgress() / 1000.0) * dur);
                    mediaPlayer.setTime(targetMs);
                    emitState(mediaPlayer.isPlaying() ? "playing" : "paused");
                }
                showOverlayTemporarily();
            }
        });

        LinearLayout.LayoutParams seekLp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1.0f
        );
        seekLp.setMargins(dp(8), 0, dp(8), 0);
        timelineRow.addView(timeCurrentLabel);
        timelineRow.addView(timelineSeekBar, seekLp);
        timelineRow.addView(timeTotalLabel);
        bottomOverlayBar.addView(timelineRow, timelineRowLp);

        // Controls row
        LinearLayout controlsRow = new LinearLayout(getContext());
        controlsRow.setOrientation(LinearLayout.HORIZONTAL);
        controlsRow.setGravity(Gravity.CENTER);

        Button backBtn = makePillButton("-10s", Color.parseColor("#33FFFFFF"), 0);
        backBtn.setOnClickListener(v -> {
            seekRelativeMs(-10000L);
            showOverlayTemporarily();
        });

        overlayPlayBtn = makePillButton("Pause", Color.parseColor("#FFEC4899"), 0);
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

        Button fwdBtn = makePillButton("+10s", Color.parseColor("#33FFFFFF"), 0);
        fwdBtn.setOnClickListener(v -> {
            seekRelativeMs(10000L);
            showOverlayTemporarily();
        });

        Button exitBtn = makePillButton("Exit", Color.parseColor("#AA6B21A8"), 0);
        exitBtn.setOnClickListener(v -> applyFullscreenUi(false));

        controlsRow.addView(backBtn);
        controlsRow.addView(overlayPlayBtn);
        controlsRow.addView(fwdBtn);
        controlsRow.addView(exitBtn);
        bottomOverlayBar.addView(controlsRow);

        FrameLayout.LayoutParams overlayLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        overlayLp.setMargins(dp(20), 0, dp(20), dp(14));
        videoContainer.addView(bottomOverlayBar, overlayLp);

        View.OnClickListener toggleOverlay = v -> {
            if (isFullscreen) {
                if (chatPopupOpen) {
                    setChatPopupVisible(false);
                    return;
                }
                if (bottomOverlayBar.getVisibility() == View.VISIBLE) {
                    uiHandler.removeCallbacks(hideOverlayTask);
                    bottomOverlayBar.setVisibility(View.GONE);
                    topRightPills.setVisibility(View.GONE);
                } else {
                    showOverlayTemporarily();
                }
            }
        };
        videoTextureView.setOnClickListener(toggleOverlay);
        videoContainer.setOnClickListener(toggleOverlay);

        int width = Math.min(
            getActivity().getResources().getDisplayMetrics().widthPixels,
            getActivity().getResources().getDisplayMetrics().heightPixels
        );
        int videoHeight = (int) (width * 9.0f / 16.0f);
        rootColumn.addView(videoContainer, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, videoHeight));

        LinearLayout.LayoutParams webParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1.0f
        );
        rootColumn.addView(webView, webParams);
        parent.addView(rootColumn, index, origParams);
        ViewCompat.requestApplyInsets(rootColumn);
        layoutAttached = true;
    }

    private void sendCurrentChatInput() {
        if (chatInput == null) return;
        String text = chatInput.getText().toString().trim();
        if (text.isEmpty()) return;
        chatInput.setText("");
        emitUiAction("sendChat", text);
    }

    private void attachVout() {
        if (mediaPlayer == null || videoTextureView == null || !surfaceReady) return;
        IVLCVout vout = mediaPlayer.getVLCVout();
        if (!vout.areViewsAttached()) {
            vout.setVideoView(videoTextureView);
            vout.attachViews((vout1, width, height, visibleWidth, visibleHeight, sarNum, sarDen) -> {
                vidW = width;
                vidH = height;
                vidVisW = visibleWidth;
                vidVisH = visibleHeight;
                vidSarNum = sarNum;
                vidSarDen = sarDen;
                uiHandler.post(this::applyVideoAspectLayout);
            });
        }
        int w = surfaceW > 0 ? surfaceW : videoTextureView.getWidth();
        int h = surfaceH > 0 ? surfaceH : videoTextureView.getHeight();
        if (w > 0 && h > 0) {
            vout.setWindowSize(w, h);
        }
    }

    private void ensurePlayer() {
        ensureNativeContainer();
        if (libVlc == null) {
            ArrayList<String> options = new ArrayList<>();
            options.add("--aout=opensles");
            options.add("--audio-time-stretch");
            options.add("--network-caching=1200");
            libVlc = new LibVLC(getContext(), options);
        }
        if (mediaPlayer == null) {
            mediaPlayer = new MediaPlayer(libVlc);
            mediaPlayer.setVideoScale(MediaPlayer.ScaleType.SURFACE_BEST_FIT);
            mediaPlayer.setEventListener(event -> {
                if (event.type == MediaPlayer.Event.Vout && event.getVoutCount() > 0) {
                    hasRenderedVout = true;
                    uiHandler.removeCallbacks(voutFallbackTask);
                    uiHandler.post(() -> {
                        if (loadingBadge != null) loadingBadge.setVisibility(View.GONE);
                    });
                } else if (event.type == MediaPlayer.Event.EncounteredError) {
                    if (currentUseHw && !triedSoftwareFallback && (activeUri != null || activeUrl != null)) {
                        triedSoftwareFallback = true;
                        uiHandler.post(() -> startMediaNow(false));
                    } else {
                        uiHandler.post(() -> {
                            if (loadingBadge != null) {
                                loadingBadge.setText("Cannot decode this video.");
                                loadingBadge.setVisibility(View.VISIBLE);
                            }
                        });
                        emitUiAction("videoError", "Could not decode this video file or stream.");
                    }
                } else if (event.type == MediaPlayer.Event.Playing) {
                    emitState("playing");
                } else if (event.type == MediaPlayer.Event.Paused) {
                    emitState("paused");
                } else if (event.type == MediaPlayer.Event.Stopped || event.type == MediaPlayer.Event.EndReached) {
                    emitState("stopped");
                } else if (event.type == MediaPlayer.Event.TimeChanged) {
                    long now = System.currentTimeMillis();
                    if (now - lastTimeEmitMs >= 900) {
                        lastTimeEmitMs = now;
                        emitState(mediaPlayer.isPlaying() ? "playing" : "paused");
                    }
                }
            });
        }
        attachVout();
    }

    private static String formatClockMs(long ms) {
        long totalSec = Math.max(0L, ms / 1000L);
        long hrs = totalSec / 3600L;
        long mins = (totalSec % 3600L) / 60L;
        long secs = totalSec % 60L;
        if (hrs > 0L) {
            return String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs);
        }
        return String.format(Locale.US, "%02d:%02d", mins, secs);
    }

    private void emitState(String state) {
        if (mediaPlayer == null) return;
        final long curMs = Math.max(0L, mediaPlayer.getTime());
        final long durMs = Math.max(0L, mediaPlayer.getLength());
        if (getActivity() != null) {
            final String label = "playing".equals(state) ? "Pause" : "Play";
            getActivity().runOnUiThread(() -> {
                if (overlayPlayBtn != null) {
                    overlayPlayBtn.setText(label);
                }
                if (!isSeekingTimeline) {
                    if (timeCurrentLabel != null) timeCurrentLabel.setText(formatClockMs(curMs));
                    if (timeTotalLabel != null) timeTotalLabel.setText(formatClockMs(durMs));
                    if (timelineSeekBar != null && durMs > 0L) {
                        int progress = (int) Math.min(1000L, Math.max(0L, (curMs * 1000L) / durMs));
                        timelineSeekBar.setProgress(progress);
                    }
                }
            });
        }
        JSObject payload = new JSObject();
        payload.put("state", state);
        payload.put("positionSec", curMs / 1000.0);
        payload.put("durationSec", durMs / 1000.0);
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
        return "Movie Video";
    }

    private long queryFileSize(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (idx >= 0 && !cursor.isNull(idx)) {
                    long sz = cursor.getLong(idx);
                    if (sz > 0) return sz;
                }
            }
        } catch (Exception ignored) {
        }
        try (AssetFileDescriptor afd = getContext().getContentResolver().openAssetFileDescriptor(uri, "r")) {
            if (afd != null && afd.getLength() > 0) return afd.getLength();
        } catch (Exception ignored) {
        }
        try (ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(uri, "r")) {
            if (pfd != null && pfd.getStatSize() > 0) return pfd.getStatSize();
        } catch (Exception ignored) {
        }
        return 0L;
    }

    private String guessMimeType(Uri uri, String fileName) {
        try {
            String t = getContext().getContentResolver().getType(uri);
            if (t != null && !t.isEmpty()) return t;
        } catch (Exception ignored) {
        }
        String lower = fileName == null ? "" : fileName.toLowerCase(Locale.US);
        if (lower.endsWith(".mkv")) return "video/x-matroska";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".avi")) return "video/x-msvideo";
        if (lower.endsWith(".mov")) return "video/quicktime";
        return "video/mp4";
    }

    private void closeChunkReader() {
        synchronized (chunkReadLock) {
            if (chunkReadChannel != null) {
                try { chunkReadChannel.close(); } catch (Exception ignored) {}
                chunkReadChannel = null;
            }
            if (chunkReadFis != null) {
                try { chunkReadFis.close(); } catch (Exception ignored) {}
                chunkReadFis = null;
            }
            if (chunkReadPfd != null) {
                try { chunkReadPfd.close(); } catch (Exception ignored) {}
                chunkReadPfd = null;
            }
            chunkReadUri = null;
        }
    }

    private void cancelAllPendingChunks() {
        for (String key : pendingStreamChunks.keySet()) {
            CompletableFuture<byte[]> fut = pendingStreamChunks.remove(key);
            if (fut != null) fut.complete(null);
        }
    }

    private synchronized int ensureLoopbackServer() throws IOException {
        if (loopbackServerSocket != null && !loopbackServerSocket.isClosed() && loopbackPort > 0) {
            return loopbackPort;
        }
        InetAddress loopback = InetAddress.getByAddress(new byte[]{127, 0, 0, 1});
        loopbackServerSocket = new ServerSocket(0, 16, loopback);
        loopbackPort = loopbackServerSocket.getLocalPort();
        final ServerSocket ss = loopbackServerSocket;
        httpExecutor.execute(() -> {
            while (!ss.isClosed()) {
                try {
                    final Socket client = ss.accept();
                    httpExecutor.execute(() -> handleHttpClient(client));
                } catch (IOException ignored) {
                    if (ss.isClosed()) break;
                }
            }
        });
        return loopbackPort;
    }

    private void handleHttpClient(Socket client) {
        try {
            client.setSoTimeout(20000);
            BufferedReader reader = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
            OutputStream out = client.getOutputStream();

            String reqLine = reader.readLine();
            if (reqLine == null || reqLine.isEmpty()) {
                client.close();
                return;
            }
            String[] parts = reqLine.split(" ");
            String method = parts.length > 0 ? parts[0].toUpperCase(Locale.US) : "GET";
            String path = parts.length > 1 ? parts[1] : "/";

            String rangeHeader = null;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim().toLowerCase(Locale.US);
                    if ("range".equals(name)) {
                        rangeHeader = line.substring(colon + 1).trim();
                    }
                }
            }

            final String expectedStreamId = remoteStreamId;
            final long totalSize = remoteFileSize;
            final String mime = remoteMimeType != null ? remoteMimeType : "video/mp4";

            if (expectedStreamId == null || totalSize <= 0 || !path.startsWith("/stream/" + expectedStreamId)) {
                byte[] resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII);
                out.write(resp);
                out.flush();
                client.close();
                return;
            }

            long start = 0L;
            long end = totalSize - 1L;
            boolean hasRange = false;

            if (rangeHeader != null && rangeHeader.toLowerCase(Locale.US).startsWith("bytes=")) {
                hasRange = true;
                String spec = rangeHeader.substring(6).trim();
                int comma = spec.indexOf(',');
                if (comma >= 0) spec = spec.substring(0, comma).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String left = spec.substring(0, dash).trim();
                    String right = spec.substring(dash + 1).trim();
                    if (left.isEmpty() && !right.isEmpty()) {
                        long suffix = Long.parseLong(right);
                        start = Math.max(0L, totalSize - suffix);
                    } else if (!left.isEmpty()) {
                        start = Long.parseLong(left);
                        if (!right.isEmpty()) {
                            end = Math.min(totalSize - 1L, Long.parseLong(right));
                        }
                    }
                }
            }

            if (start < 0 || start >= totalSize || end < start) {
                String hdr = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + totalSize + "\r\nConnection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                out.flush();
                client.close();
                return;
            }

            long contentLen = (end - start) + 1L;
            StringBuilder headers = new StringBuilder();
            if (hasRange) {
                headers.append("HTTP/1.1 206 Partial Content\r\n");
                headers.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(totalSize).append("\r\n");
            } else {
                headers.append("HTTP/1.1 200 OK\r\n");
            }
            headers.append("Accept-Ranges: bytes\r\n");
            headers.append("Content-Type: ").append(mime).append("\r\n");
            headers.append("Content-Length: ").append(contentLen).append("\r\n");
            headers.append("Connection: close\r\n\r\n");
            out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();

            if ("HEAD".equals(method)) {
                client.close();
                return;
            }

            long pos = start;
            while (pos <= end && expectedStreamId.equals(remoteStreamId)) {
                int want = (int) Math.min(49152L, (end - pos) + 1L);
                String reqId = UUID.randomUUID().toString();
                CompletableFuture<byte[]> fut = new CompletableFuture<>();
                pendingStreamChunks.put(reqId, fut);

                JSObject reqEvt = new JSObject();
                reqEvt.put("streamId", expectedStreamId);
                reqEvt.put("reqId", reqId);
                reqEvt.put("offset", pos);
                reqEvt.put("length", want);
                notifyListeners("streamChunkRequest", reqEvt);

                byte[] chunk = null;
                try {
                    chunk = fut.get(15, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                    pendingStreamChunks.remove(reqId);
                }
                if (chunk == null || chunk.length == 0) {
                    break;
                }
                out.write(chunk);
                out.flush();
                pos += chunk.length;
            }
        } catch (Exception ignored) {
        } finally {
            try { client.close(); } catch (Exception ignored) {}
        }
    }

    private void closeFds() {
        if (activeAfd != null) {
            try {
                activeAfd.close();
            } catch (Exception ignored) {
            }
            activeAfd = null;
        }
        if (activePfd != null) {
            try {
                activePfd.close();
            } catch (Exception ignored) {
            }
            activePfd = null;
        }
    }

    private void startMediaNow(boolean useHw) {
        if (activeUri == null && activeUrl == null) return;
        if (!surfaceReady) {
            pendingStart = true;
            return;
        }
        try {
            currentUseHw = useHw;
            hasRenderedVout = false;
            vidVisW = 0;
            vidVisH = 0;
            uiHandler.removeCallbacks(voutFallbackTask);

            if (loadingBadge != null) {
                loadingBadge.setText(useHw ? "Loading video..." : "Switching to compatibility mode...");
                loadingBadge.setVisibility(View.VISIBLE);
            }

            ensurePlayer();
            if (mediaPlayer.isPlaying()) {
                mediaPlayer.stop();
            }
            closeFds();

            Media media;
            if (activeUri != null) {
                activeAfd = getContext().getContentResolver().openAssetFileDescriptor(activeUri, "r");
                if (activeAfd != null) {
                    media = new Media(libVlc, activeAfd);
                } else {
                    activePfd = getContext().getContentResolver().openFileDescriptor(activeUri, "r");
                    if (activePfd == null) {
                        if (loadingBadge != null) loadingBadge.setVisibility(View.GONE);
                        emitUiAction("videoError", "Unable to open selected video file.");
                        return;
                    }
                    media = new Media(libVlc, activePfd.getFileDescriptor());
                }
            } else {
                media = new Media(libVlc, Uri.parse(activeUrl));
            }

            media.setHWDecoderEnabled(useHw, false);
            mediaPlayer.setMedia(media);
            media.release();
            mediaPlayer.play();
            setKeepScreenOn(true);

            if (useHw) {
                uiHandler.postDelayed(voutFallbackTask, 2000L);
            }
        } catch (Exception ex) {
            if (loadingBadge != null) loadingBadge.setVisibility(View.GONE);
            emitUiAction("videoError", "Could not play video: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void pickAndLoadMedia(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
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
        long fileSize = queryFileSize(uri);
        String mimeType = guessMimeType(uri, fileName);
        closeChunkReader();
        activeUri = uri;
        activeUrl = null;
        remoteStreamId = null;
        triedSoftwareFallback = false;

        getActivity().runOnUiThread(() -> {
            ensureNativeContainer();
            videoContainer.setVisibility(View.VISIBLE);
            applyFullscreenUi(true);
            videoContainer.post(() -> {
                if (surfaceReady) startMediaNow(true);
                else pendingStart = true;
            });

            JSObject res = new JSObject();
            res.put("title", fileName);
            res.put("fileSize", fileSize);
            res.put("mimeType", mimeType);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void readMediaChunk(PluginCall call) {
        final Uri uri = activeUri;
        if (uri == null) {
            call.reject("No active local video file");
            return;
        }
        final double rawOffset = call.getDouble("offset", 0.0);
        final long offset = Math.max(0L, Math.round(rawOffset));
        final int length = Math.min(262144, Math.max(1, call.getInt("length", 65536)));

        chunkExecutor.execute(() -> {
            synchronized (chunkReadLock) {
                try {
                    if (chunkReadChannel == null || !uri.equals(chunkReadUri)) {
                        closeChunkReader();
                        chunkReadPfd = getContext().getContentResolver().openFileDescriptor(uri, "r");
                        if (chunkReadPfd == null) {
                            call.reject("Cannot open video for streaming");
                            return;
                        }
                        chunkReadFis = new FileInputStream(chunkReadPfd.getFileDescriptor());
                        chunkReadChannel = chunkReadFis.getChannel();
                        chunkReadUri = uri;
                    }
                    byte[] buf = new byte[length];
                    ByteBuffer bb = ByteBuffer.wrap(buf);
                    int totalRead = 0;
                    long pos = offset;
                    while (totalRead < length) {
                        int n = chunkReadChannel.read(bb, pos);
                        if (n <= 0) break;
                        totalRead += n;
                        pos += n;
                    }
                    JSObject res = new JSObject();
                    res.put("bytesRead", totalRead);
                    res.put("dataBase64", totalRead > 0 ? Base64.encodeToString(buf, 0, totalRead, Base64.NO_WRAP) : "");
                    call.resolve(res);
                } catch (Exception ex) {
                    closeChunkReader();
                    call.reject("Chunk read failed: " + ex.getMessage());
                }
            }
        });
    }

    @PluginMethod
    public void startRemoteStream(PluginCall call) {
        String streamId = call.getString("streamId", "").trim();
        double rawSize = call.getDouble("fileSize", 0.0);
        long fileSize = Math.max(0L, Math.round(rawSize));
        String mimeType = call.getString("mimeType", "video/mp4");
        boolean autoFullscreen = Boolean.TRUE.equals(call.getBoolean("autoFullscreen", true));

        if (streamId.isEmpty() || fileSize <= 0) {
            call.reject("Invalid stream parameters");
            return;
        }
        try {
            int port = ensureLoopbackServer();
            cancelAllPendingChunks();
            remoteStreamId = streamId;
            remoteFileSize = fileSize;
            remoteMimeType = (mimeType == null || mimeType.isEmpty()) ? "video/mp4" : mimeType;

            activeUri = null;
            activeUrl = "http://127.0.0.1:" + port + "/stream/" + streamId;
            triedSoftwareFallback = false;

            getActivity().runOnUiThread(() -> {
                ensureNativeContainer();
                videoContainer.setVisibility(View.VISIBLE);
                applyFullscreenUi(autoFullscreen);
                videoContainer.post(() -> {
                    if (surfaceReady) startMediaNow(true);
                    else pendingStart = true;
                });
                call.resolve();
            });
        } catch (Exception ex) {
            call.reject("Could not start stream server: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void provideStreamChunk(PluginCall call) {
        String reqId = call.getString("reqId", "");
        String dataB64 = call.getString("dataBase64", "");
        CompletableFuture<byte[]> fut = pendingStreamChunks.remove(reqId);
        if (fut != null) {
            if (dataB64 != null && !dataB64.isEmpty()) {
                try {
                    fut.complete(Base64.decode(dataB64, Base64.DEFAULT));
                } catch (Exception e) {
                    fut.complete(null);
                }
            } else {
                fut.complete(null);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void stopRemoteStream(PluginCall call) {
        remoteStreamId = null;
        remoteFileSize = 0L;
        cancelAllPendingChunks();
        getActivity().runOnUiThread(() -> {
            if (activeUrl != null && activeUrl.startsWith("http://127.0.0.1:")) {
                if (isFullscreen) applyFullscreenUi(false);
                if (mediaPlayer != null) mediaPlayer.stop();
                if (loadingBadge != null) loadingBadge.setVisibility(View.GONE);
                if (videoContainer != null) videoContainer.setVisibility(View.GONE);
                activeUrl = null;
                bridge.getWebView().setVisibility(View.VISIBLE);
                setKeepScreenOn(false);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void loadUrlMedia(PluginCall call) {
        String url = call.getString("url", "").trim();
        if (url.isEmpty()) {
            call.reject("Missing video URL");
            return;
        }
        boolean autoFullscreen = Boolean.TRUE.equals(call.getBoolean("autoFullscreen", true));
        activeUri = null;
        activeUrl = url;
        triedSoftwareFallback = false;

        getActivity().runOnUiThread(() -> {
            ensureNativeContainer();
            videoContainer.setVisibility(View.VISIBLE);
            applyFullscreenUi(autoFullscreen);
            videoContainer.post(() -> {
                if (surfaceReady) startMediaNow(true);
                else pendingStart = true;
            });
            call.resolve();
        });
    }

    @PluginMethod
    public void syncOverlayState(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            boolean micOn = Boolean.TRUE.equals(call.getBoolean("micOn", false));
            boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", false));
            boolean partnerSpeaking = Boolean.TRUE.equals(call.getBoolean("partnerSpeaking", false));
            int unreadCount = call.getInt("unreadCount", 0);
            JSArray msgs = call.getArray("messages");

            if (micPillBtn != null) {
                if (!micOn) {
                    micPillBtn.setText("Mic Off");
                    micPillBtn.setBackground(roundedBg(Color.parseColor("#CC1E1038"), 16, Color.parseColor("#66FFFFFF")));
                    if (micOffBtn != null) micOffBtn.setVisibility(View.GONE);
                } else if (muted) {
                    micPillBtn.setText(partnerSpeaking ? "Muted (Partner Talking)" : "Mic Muted");
                    micPillBtn.setBackground(roundedBg(Color.parseColor("#CC78350F"), 16, Color.parseColor("#88FBBF24")));
                    if (micOffBtn != null) micOffBtn.setVisibility(View.VISIBLE);
                } else {
                    micPillBtn.setText(partnerSpeaking ? "Mic Live (Talking)" : "Mic Live");
                    micPillBtn.setBackground(roundedBg(Color.parseColor("#CC065F46"), 16, Color.parseColor("#8834D399")));
                    if (micOffBtn != null) micOffBtn.setVisibility(View.VISIBLE);
                }
            }

            if (chatPillBtn != null) {
                chatPillBtn.setText(unreadCount > 0 ? "Chat (" + unreadCount + ")" : "Chat");
            }

            if (chatMessagesList != null && msgs != null) {
                chatMessagesList.removeAllViews();
                String latestPartnerId = null;
                String latestPartnerPreview = null;

                for (int i = 0; i < msgs.length(); i++) {
                    JSONObject item = msgs.optJSONObject(i);
                    if (item == null) continue;
                    String id = item.optString("id", "");
                    String sender = item.optString("sender", "Partner");
                    String body = item.optString("body", "");
                    boolean isSelf = item.optBoolean("isSelf", false);

                    TextView row = new TextView(getContext());
                    row.setText((isSelf ? "You: " : sender + ": ") + body);
                    row.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
                    row.setTextColor(isSelf ? Color.parseColor("#BAE6FD") : Color.parseColor("#FBCFE8"));
                    row.setPadding(dp(8), dp(4), dp(8), dp(4));
                    row.setBackground(roundedBg(
                        Color.parseColor(isSelf ? "#330284C7" : "#33EC4899"),
                        10,
                        0
                    ));
                    LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    );
                    rlp.setMargins(0, 0, 0, dp(4));
                    chatMessagesList.addView(row, rlp);

                    if (!isSelf) {
                        latestPartnerId = id;
                        latestPartnerPreview = sender + ": " + body;
                    }
                }

                if (chatScrollView != null && chatPopupOpen) {
                    chatScrollView.post(() -> chatScrollView.fullScroll(View.FOCUS_DOWN));
                }

                if (isFullscreen && !chatPopupOpen && latestPartnerId != null
                    && !latestPartnerId.equals(lastSeenToastMsgId)
                    && chatToastBanner != null) {
                    lastSeenToastMsgId = latestPartnerId;
                    chatToastBanner.setText(latestPartnerPreview);
                    chatToastBanner.setVisibility(View.VISIBLE);
                    uiHandler.removeCallbacks(hideToastTask);
                    uiHandler.postDelayed(hideToastTask, 4000L);
                }
            }
            call.resolve();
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
            uiHandler.removeCallbacks(voutFallbackTask);
            uiHandler.removeCallbacks(hideOverlayTask);
            uiHandler.removeCallbacks(hideToastTask);
            pendingStart = false;
            if (isFullscreen) {
                applyFullscreenUi(false);
            }
            if (mediaPlayer != null) {
                mediaPlayer.stop();
            }
            if (loadingBadge != null) {
                loadingBadge.setVisibility(View.GONE);
            }
            if (videoContainer != null) {
                videoContainer.setVisibility(View.GONE);
            }
            activeUri = null;
            activeUrl = null;
            remoteStreamId = null;
            cancelAllPendingChunks();
            bridge.getWebView().setVisibility(View.VISIBLE);
            setKeepScreenOn(false);
            closeFds();
            closeChunkReader();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        uiHandler.removeCallbacksAndMessages(null);
        remoteStreamId = null;
        cancelAllPendingChunks();
        if (loopbackServerSocket != null) {
            try { loopbackServerSocket.close(); } catch (Exception ignored) {}
            loopbackServerSocket = null;
        }
        if (mediaPlayer != null) {
            if (mediaPlayer.getVLCVout().areViewsAttached()) {
                mediaPlayer.getVLCVout().detachViews();
            }
            mediaPlayer.release();
            mediaPlayer = null;
        }
        if (libVlc != null) {
            libVlc.release();
            libVlc = null;
        }
        closeFds();
        closeChunkReader();
        chunkExecutor.shutdownNow();
        httpExecutor.shutdownNow();
        super.handleOnDestroy();
    }
}
