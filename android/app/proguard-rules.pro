# youtubedl-android lee los JSON con Jackson, que usa reflexión.
-keep class com.yausername.** { *; }
-keep class com.fasterxml.jackson.** { *; }

# Con esto descomprime Python y ffmpeg, y crea por reflexión los campos de los zip.
-keep class org.apache.commons.compress.** { *; }
-keep class org.apache.commons.io.** { *; }
-dontwarn org.apache.commons.compress.**
-dontwarn org.apache.commons.io.**
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-dontwarn java.beans.**
-dontwarn org.w3c.dom.bootstrap.**

# Los fallos que se registran se tienen que poder leer.
-dontobfuscate
