# ML Kit finds these by name and calls their empty constructor. Its own rules
# keep only the classes, and R8 then removes the constructors.
-keep class * implements com.google.firebase.components.ComponentRegistrar {
  <init>();
}
