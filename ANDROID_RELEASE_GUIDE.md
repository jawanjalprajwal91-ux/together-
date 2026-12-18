# TOGETHER — Android Build & Release Guide

## 1. Permissions & Privacy Configuration

TOGETHER is strictly **audio-only** (no camera, no video calling, no background mic recording).
In `client/android/app/src/main/AndroidManifest.xml`:
- Required permissions:
  - `android.permission.INTERNET`
  - `android.permission.ACCESS_NETWORK_STATE`
  - `android.permission.RECORD_AUDIO` (explicit user action only)
  - `android.permission.MODIFY_AUDIO_SETTINGS`
- **No `android.permission.CAMERA`** is requested.

---

## 2. Built-In LibVLC Video Engine

`org.videolan.android:libvlc-all:3.6.0` and `TogetherLibVlcPlugin.java` are already integrated and registered in `client/android/app/`, allowing MKV/MP4/HEVC/AC3 playback directly inside the Android APK.

---

## 3. Building the Android APK (1-Click or CLI)

- **Easy Way:** Double-click **`Build-Android-APK.cmd`** at the root of `together/` to rebuild the UI and output **`TOGETHER-Android.apk`**.
- **Manual CLI:**
  ```cmd
  cd C:\Users\user\.gemini\antigravity\scratch\together\client
  npm.cmd run build
  npx.cmd cap sync android
  cd android
  gradlew.bat assembleDebug
  ```

---

## 4. Preparing a Signed Production Release (Play Store / Distribution)

1. **Generate a release keystore (keep this file & password safe and backed up!):**
   ```cmd
   "C:\Program Files\Java\jdk-21\bin\keytool.exe" -genkey -v -keystore together-release.keystore -alias together -keyalg RSA -keysize 2048 -validity 10000
   ```
2. **Configure signing in `client/android/app/build.gradle`** (use environment variables or `keystore.properties`—never commit passwords to git).
3. **Build the signed Android App Bundle (`.aab`) for Google Play:**
   ```cmd
   cd C:\Users\user\.gemini\antigravity\scratch\together\client\android
   gradlew.bat bundleRelease
   ```
4. **Play Console Declarations:**
   - **Data Safety / Permissions:** Declare `RECORD_AUDIO` is used solely for optional user-initiated live peer-to-peer voice chat (never recorded by default, no camera usage).
   - **Target SDK:** Configured to Android SDK 35 (`android-35`).
   - **HTTPS Backend:** Point the app to your hosted `https://` TOGETHER server (with `COOKIE_SECURE=true`).
