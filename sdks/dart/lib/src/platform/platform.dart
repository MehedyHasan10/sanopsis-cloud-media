/// Platform-specific helpers, selected at compile time so the package also compiles for the web
/// (no `dart:io` import outside platform_io.dart).
library;

export 'platform_stub.dart'
    if (dart.library.io) 'platform_io.dart'
    if (dart.library.html) 'platform_web.dart'
    if (dart.library.js_interop) 'platform_web.dart';
