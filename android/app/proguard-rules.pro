# ML Kit finds its registrars by name and calls their empty constructors. Its own rule keeps only the classes, and R8 then
# removes the constructors, so FaceDetection and ImageLabeling clients fail with a null pointer in release builds only.
-keepclassmembers class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
# kotlinx.serialization keeps generated serializers through its own rules.
# Credential Manager loads the Play Services provider reflectively.
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** { *; }
