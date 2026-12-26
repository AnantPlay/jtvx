# DefaultMediaSourceFactory finds these by name
-keep class androidx.media3.exoplayer.dash.DashMediaSource$Factory { <init>(androidx.media3.datasource.DataSource$Factory); }
-keep class androidx.media3.exoplayer.hls.HlsMediaSource$Factory { <init>(androidx.media3.datasource.DataSource$Factory); }
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
-keepattributes *Annotation*,SourceFile,LineNumberTable
-dontobfuscate
-dontwarn **
