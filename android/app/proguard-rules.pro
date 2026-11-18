# kotlinx.serialization keeps generated serializers through its own rules.
# Credential Manager loads the Play Services provider reflectively.
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** { *; }
