# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
# Keep Capacitor bridge, custom plugins, and LibVLC JNI/Java classes intact
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class app.together.couple.** { *; }
-keepclassmembers class app.together.couple.** {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep class org.videolan.libvlc.** { *; }
-dontwarn org.videolan.libvlc.**
-dontwarn com.getcapacitor.**
