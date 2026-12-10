import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runProcess } from './process';

export interface ToolPaths {
  ffmpeg: string;
  ffprobe: string;
  pdftoppm: string;
  pdfinfo: string;
  ghostscript: string;
  tempDir: string;
}

/** Grabs one video frame at `seconds` as PNG. `input` may be a local path or an internal URL. */
export async function extractVideoFrame(tools: ToolPaths, input: string, seconds: number, timeoutMs = 30_000): Promise<Buffer> {
  return runProcess(
    tools.ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, seconds)), '-i', input, '-frames:v', '1', '-an', '-sn', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
    { timeoutMs, maxOutputBytes: 200 * 1024 * 1024 },
  );
}

export interface ProbeResult {
  duration?: number;
  width?: number;
  height?: number;
  frameRate?: number;
  bitrate?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: boolean;
  hasVideo: boolean;
  rotation?: number;
  sampleRate?: number;
  channels?: number;
  formatName?: string;
  tags: Record<string, string>;
}

/** ffprobe summary (streams + container). Limits probing so malformed files cannot stall it. */
export async function probeMedia(tools: ToolPaths, input: string, timeoutMs = 60_000): Promise<ProbeResult> {
  const out = await runProcess(tools.ffprobe, ['-v', 'error', '-probesize', '50M', '-analyzeduration', '20M', '-print_format', 'json', '-show_format', '-show_streams', input], {
    timeoutMs,
    maxOutputBytes: 10 * 1024 * 1024,
  });
  const json = JSON.parse(out.toString('utf8')) as {
    format?: { duration?: string; bit_rate?: string; format_name?: string; tags?: Record<string, string> };
    streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; sample_rate?: string; channels?: number; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[]; disposition?: { attached_pic?: number } }[];
  };
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams.find((s) => s.codec_type === 'audio');
  const rate = (r?: string) => {
    if (!r) return undefined;
    const [n, d] = r.split('/').map(Number);
    return n && d ? Math.round((n / d) * 1000) / 1000 : undefined;
  };
  const rotation = video?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? (video?.tags?.rotate ? Number(video.tags.rotate) : undefined);
  const swap = rotation !== undefined && Math.abs(rotation) % 180 === 90;
  return {
    duration: json.format?.duration ? Number(json.format.duration) : undefined,
    width: swap ? video?.height : video?.width,
    height: swap ? video?.width : video?.height,
    frameRate: rate(video?.avg_frame_rate) ?? rate(video?.r_frame_rate),
    bitrate: json.format?.bit_rate ? Number(json.format.bit_rate) : undefined,
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    hasAudio: !!audio,
    hasVideo: !!video,
    rotation,
    sampleRate: audio?.sample_rate ? Number(audio.sample_rate) : undefined,
    channels: audio?.channels,
    formatName: json.format?.format_name,
    tags: json.format?.tags ?? {},
  };
}

/** Renders one PDF page to PNG at a width (or 150 DPI). */
export async function renderPdfPage(tools: ToolPaths, pdfPath: string, page: number, width?: number, timeoutMs = 60_000): Promise<Buffer> {
  const dir = await mkdtemp(join(tools.tempDir, 'pdf-'));
  try {
    const args = ['-f', String(page), '-l', String(page), '-png', '-singlefile'];
    if (width) args.push('-scale-to-x', String(Math.min(8192, width)), '-scale-to-y', '-1');
    else args.push('-r', '150');
    await runProcess(tools.pdftoppm, [...args, pdfPath, join(dir, 'page')], { timeoutMs });
    return await readFile(join(dir, 'page.png'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Renders a range of PDF pages; returns PNG/JPEG buffers in page order. */
export async function renderPdfPages(tools: ToolPaths, pdfPath: string, first: number, last: number, format: 'png' | 'jpeg', dpi: number, timeoutMs = 300_000): Promise<Buffer[]> {
  const dir = await mkdtemp(join(tools.tempDir, 'pdfpages-'));
  try {
    await runProcess(tools.pdftoppm, ['-f', String(first), '-l', String(last), format === 'png' ? '-png' : '-jpeg', '-r', String(dpi), pdfPath, join(dir, 'p')], { timeoutMs });
    const files = (await readdir(dir)).filter((f) => f.startsWith('p-')).sort((a, b) => Number(a.match(/(\d+)/)![1]) - Number(b.match(/(\d+)/)![1]));
    return Promise.all(files.map((f) => readFile(join(dir, f))));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export interface PdfInfo {
  pages?: number;
  title?: string;
  author?: string;
  creator?: string;
  producer?: string;
  encrypted?: boolean;
  pageSize?: string;
  pdfVersion?: string;
}

export async function pdfInfo(tools: ToolPaths, pdfPath: string): Promise<PdfInfo> {
  const out = (await runProcess(tools.pdfinfo, [pdfPath], { timeoutMs: 30_000, maxOutputBytes: 1024 * 1024 })).toString('utf8');
  const field = (name: string) => out.match(new RegExp(`^${name}:\\s*(.*)$`, 'm'))?.[1]?.trim();
  return {
    pages: field('Pages') ? Number(field('Pages')) : undefined,
    title: field('Title') || undefined,
    author: field('Author') || undefined,
    creator: field('Creator') || undefined,
    producer: field('Producer') || undefined,
    encrypted: field('Encrypted')?.startsWith('yes'),
    pageSize: field('Page size'),
    pdfVersion: field('PDF version'),
  };
}

/** Lossy PDF compression via Ghostscript (images downsampled per preset). */
export async function compressPdf(tools: ToolPaths, input: string, output: string, preset: 'screen' | 'ebook' | 'printer' | 'prepress', timeoutMs = 600_000): Promise<void> {
  await runProcess(
    tools.ghostscript,
    ['-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.6', `-dPDFSETTINGS=/${preset}`, '-dNOPAUSE', '-dQUIET', '-dBATCH', '-dSAFER', '-dDetectDuplicateImages=true', `-sOutputFile=${output}`, input],
    { timeoutMs },
  );
}

export async function writeTemp(tools: ToolPaths, name: string, data: Buffer): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tools.tempDir, 'cm-'));
  const path = join(dir, name);
  await writeFile(path, data);
  return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
