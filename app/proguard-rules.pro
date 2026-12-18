# kotlinx.serialization
-keepattributes *Annotation*,InnerClasses,Signature,EnclosingMethod
-dontnote kotlinx.serialization.SerializationKt
-keep,includedescriptorclasses class com.openmausbot.companion.**$$serializer { *; }
-keepclassmembers class com.openmausbot.companion.** {
    *** Companion;
}
-keepclasseswithmembers class com.openmausbot.companion.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep @kotlinx.serialization.Serializable class com.openmausbot.companion.** { *; }

# ML Kit & Firebase Components (MlKitInitProvider / ComponentRegistrar) & CameraX
-keep class com.google.mlkit.** { *; }
-keep interface com.google.mlkit.** { *; }
-keep class com.google.firebase.components.** { *; }
-keep interface com.google.firebase.components.** { *; }
-keep class * implements com.google.firebase.components.ComponentRegistrar { *; }
-keep class com.google.android.gms.** { *; }
-keep class androidx.camera.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# Tink / EncryptedSharedPreferences
-keep class com.google.crypto.tink.** { *; }
-keep class androidx.security.crypto.** { *; }
-dontwarn com.google.crypto.tink.**

# OkHttp / Okio
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
