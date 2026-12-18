# Android VLC Compatibility Investigation & LibVLC Plugin

## Findings: External VLC for Android (`org.videolan.vlc`)

1. **No Desktop HTTP or RC/Telnet Interfaces:** Unlike Windows/macOS/Linux VLC, VLC for Android does not include the `lua/http` (`requests/status.json`) or `--extraintf=http` / `--extraintf=rc` servers.
2. **OS & Intent Restrictions:** Android 13+ blocks implicit external broadcast intents, and `ACTION_VIEW` only launches a file once—it does not give live play/pause/seek/timestamp sync.
3. **Verdict:** Direct remote control of the standalone Play Store VLC for Android app from a browser or unprivileged companion is **not reliably supported**.

## Practical Working Solutions in TOGETHER

1. **Bidirectional Cross-Mode Sync (Active Today in Web & Mobile):**
   - Partner A runs **Windows VLC Sync Mode** (`vlc-bridge`).
   - Partner B opens **Movie Room** on Android with a matching MP4/WebM file (or Watch-Party timer).
   - Play, Pause, and Seek sync in **both directions** (`Windows VLC ↔ Android Movie Room`).

2. **Embedded LibVLC Plugin (`TogetherLibVlcPlugin.kt`):**
   - When packaging TOGETHER into a native Android APK with Capacitor (Phase 7), add `implementation("org.videolan.android:libvlc-all:3.6.0")` to `android/app/build.gradle` and register `TogetherLibVlcPlugin.kt` in `MainActivity.kt` if you want native MKV/HEVC/AC3 decoding inside the Android app itself.
