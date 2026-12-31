# youtubedl-android lee los JSON con Jackson, que usa reflexión.
-keep class com.yausername.** { *; }
-keep class com.fasterxml.jackson.** { *; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-dontwarn java.beans.**
-dontwarn org.w3c.dom.bootstrap.**

# Los fallos que se registran se tienen que poder leer.
-dontobfuscate
