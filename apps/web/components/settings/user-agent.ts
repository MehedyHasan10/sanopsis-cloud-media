import { Monitor, Smartphone, Tablet, Terminal, type LucideIcon } from 'lucide-react';

/** "Chrome on Windows" from a User-Agent string (simple regexes, good enough for a session list). */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser\//.test(ua)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : /curl\//i.test(ua)
                ? 'curl'
                : /node|undici/i.test(ua)
                  ? 'Node.js'
                  : /python/i.test(ua)
                    ? 'Python'
                    : /okhttp|Dart/i.test(ua)
                      ? 'Mobile app'
                      : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad|iPod|iOS/.test(ua)
      ? 'iOS'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Android/.test(ua)
          ? 'Android'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : '';
  return os ? `${browser} on ${os}` : browser;
}

export function deviceIcon(ua: string | null | undefined, label?: string | null): LucideIcon {
  const source = `${ua ?? ''} ${label ?? ''}`;
  if (/iPad|Tablet/i.test(source)) return Tablet;
  if (/Mobile|iPhone|Android|iOS/i.test(source)) return Smartphone;
  if (/curl|node|undici|python|okhttp/i.test(source)) return Terminal;
  return Monitor;
}
