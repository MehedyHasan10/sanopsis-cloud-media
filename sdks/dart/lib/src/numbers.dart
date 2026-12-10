/// Number formatting shared by every CloudMedia SDK (see sdks/test-vectors.json).
library;

/// Formats a transformation parameter value.
///
/// Integer values print as integers (`2.0` → `2`). Other values are rounded half-up to
/// four decimals with `r = floor(n * 10000 + 0.5)` and printed with trailing zeros stripped
/// (`5.12345` → `5.1235`, `16 / 9` → `1.7778`, `-0.0005` → `-0.0005`). The decimal string is
/// produced with integer arithmetic on `r`, so it never depends on float printing.
String formatNumber(num n) {
  if (n is int) return n.toString();
  final d = n.toDouble();
  if (!d.isFinite || d == d.truncateToDouble()) return jsNumberToString(d);
  final scaled = (d * 10000 + 0.5).floorToDouble();
  // Non-integral doubles are < 2^52, so this only triggers for absurd values; keep JS output.
  if (scaled.abs() >= 9007199254740992) return jsNumberToString(d);
  final r = scaled.toInt();
  if (r == 0) return '0';
  final sign = r < 0 ? '-' : '';
  final a = r.abs();
  final whole = a ~/ 10000;
  final frac = a % 10000;
  if (frac == 0) return '$sign$whole';
  var digits = frac.toString().padLeft(4, '0');
  while (digits.endsWith('0')) {
    digits = digits.substring(0, digits.length - 1);
  }
  return '$sign$whole.$digits';
}

/// Converts a number to a string the way JavaScript's `String(n)` does for the values the SDK
/// sends (effect values, border widths, bitrates, form/query values): `2.0` → `2`, `-0.0` → `0`,
/// `0.5` → `0.5`.
String jsNumberToString(num n) {
  if (n is int) return n.toString();
  final d = n.toDouble();
  if (d.isNaN) return 'NaN';
  if (d.isInfinite) return d > 0 ? 'Infinity' : '-Infinity';
  if (d == 0) return '0';
  if (d == d.truncateToDouble() && d.abs() < 1e21) return d.toStringAsFixed(0);
  return d.toString();
}

/// Parses a numeric string like JavaScript's `Number(string)` for the inputs that matter here
/// (`"640"`, `" 0.25 "`, `"1e3"`, `"-5"`). Returns null when it is not a finite number.
num? parseNumericString(String value) {
  final s = value.trim();
  if (s.isEmpty) return null;
  final n = num.tryParse(s);
  if (n == null || !n.isFinite) return null;
  return n;
}

/// Rounds half-up like JavaScript's `Math.round` (`floor(x + 0.5)`).
int roundHalfUp(num x) => (x + 0.5).floor();

/// True when [n] has no fractional part.
bool isIntegral(num n) => n is int || (n.isFinite && n == n.truncateToDouble());
