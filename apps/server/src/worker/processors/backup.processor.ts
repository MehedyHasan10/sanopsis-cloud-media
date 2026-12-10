import { Inject, Injectable, Logger } from '@nestjs/common';
import { S3Client, HeadObjectCommand, GetObjectCommand, HeadBucketCommand, CreateBucketCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { SettingsService } from '../../common/settings.service';
import { AuditService } from '../../common/audit.service';
import { runProcess } from '../../modules/media/process';
import { StorageService } from '../../modules/storage/storage.service';
import { JobContext, PermanentJobError } from '../job-types';

const PG_DUMP = process.env.PG_DUMP_PATH || 'pg_dump';
const PG_RESTORE = process.env.PG_RESTORE_PATH || 'pg_restore';

async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** pg_dump/pg_restore accept libpq URLs but not Prisma-specific query parameters. */
function libpqUrl(url: string): string {
  const parsed = new URL(url);
  for (const key of [...parsed.searchParams.keys()]) if (!['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'connect_timeout', 'application_name'].includes(key)) parsed.searchParams.delete(key);
  return parsed.toString();
}

/**
 * Database and asset backups to a local staging directory and (when configured) an external
 * S3-compatible destination on another server. Restores are explicit admin actions.
 */
@Injectable()
export class BackupProcessor {
  private readonly logger = new Logger(BackupProcessor.name);
  private remote?: S3Client;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private get remoteConfigured(): boolean {
    return !!(this.config.BACKUP_S3_BUCKET && this.config.BACKUP_S3_ACCESS_KEY && this.config.BACKUP_S3_SECRET_KEY);
  }

  private remoteClient(): S3Client {
    this.remote ??= new S3Client({
      endpoint: this.config.BACKUP_S3_ENDPOINT,
      region: this.config.BACKUP_S3_REGION,
      forcePathStyle: !!this.config.BACKUP_S3_ENDPOINT,
      credentials: { accessKeyId: this.config.BACKUP_S3_ACCESS_KEY!, secretAccessKey: this.config.BACKUP_S3_SECRET_KEY! },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    return this.remote;
  }

  private async ensureRemoteBucket(): Promise<void> {
    const client = this.remoteClient();
    try {
      await client.send(new HeadBucketCommand({ Bucket: this.config.BACKUP_S3_BUCKET }));
    } catch {
      await client.send(new CreateBucketCommand({ Bucket: this.config.BACKUP_S3_BUCKET }));
    }
  }

  private async uploadRemote(key: string, body: Readable | Buffer, contentLength?: number): Promise<void> {
    await new Upload({ client: this.remoteClient(), params: { Bucket: this.config.BACKUP_S3_BUCKET, Key: key, Body: body, ContentLength: contentLength }, partSize: 32 * 1024 * 1024, queueSize: 4 }).done();
  }

  async backup(data: Record<string, unknown>, ctx: JobContext) {
    const kind = (['DATABASE', 'ASSETS', 'FULL'] as const).find((k) => k === data.kind) ?? 'FULL';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = resolve(this.config.BACKUP_DIR, stamp);
    const location = this.remoteConfigured ? `s3://${this.config.BACKUP_S3_BUCKET}/${stamp}/` : dir;
    const destination = this.remoteConfigured ? 's3' : 'local';
    const record = data.backupId
      ? await this.prisma.backup.update({ where: { id: String(data.backupId) }, data: { location, destination, startedAt: new Date() } })
      : await this.prisma.backup.create({ data: { kind, trigger: String(data.trigger ?? 'manual'), destination, location, createdById: (data.createdById as string) ?? null } });
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      if (this.remoteConfigured) await this.ensureRemoteBucket();
      const manifest: Record<string, unknown> = { id: record.id, kind, createdAt: new Date().toISOString(), app: this.config.APP_NAME };
      let total = 0;
      let checksum: string | undefined;
      if (kind === 'DATABASE' || kind === 'FULL') {
        const file = join(dir, 'database.dump');
        await runProcess(PG_DUMP, ['--format=custom', '--no-owner', '--no-privileges', `--file=${file}`, `--dbname=${libpqUrl(this.config.DATABASE_URL)}`], { timeoutMs: 3 * 3600_000 });
        const size = (await stat(file)).size;
        checksum = await fileSha256(file);
        total += size;
        manifest.database = { file: 'database.dump', size, sha256: checksum };
        if (this.remoteConfigured) await this.uploadRemote(`${stamp}/database.dump`, createReadStream(file), size);
        await ctx.progress(kind === 'DATABASE' ? 90 : 30);
      }
      if (kind === 'ASSETS' || kind === 'FULL') {
        const stats = await this.mirrorAssets(ctx, kind === 'FULL' ? 30 : 0);
        manifest.assets = stats;
        total += stats.bytesCopied;
      }
      await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
      if (this.remoteConfigured) await this.uploadRemote(`${stamp}/manifest.json`, Buffer.from(JSON.stringify(manifest, null, 2)));
      await this.prisma.backup.update({ where: { id: record.id }, data: { status: 'COMPLETED', finishedAt: new Date(), sizeBytes: BigInt(total), checksum } });
      await this.prune();
      return { backupId: record.id, location: record.location, sizeBytes: total, manifest };
    } catch (err) {
      await this.prisma.backup.update({ where: { id: record.id }, data: { status: 'FAILED', finishedAt: new Date(), error: (err as Error).message.slice(0, 2000) } });
      throw err;
    }
  }

  /**
   * Incremental mirror of original assets: objects already present at the destination with the
   * same size are skipped, so daily runs only copy new uploads. Destination: external S3 under
   * `objects/` (shared by all backups) or the local backup directory.
   */
  private async mirrorAssets(ctx: JobContext, progressBase: number) {
    let cursor: string | undefined;
    let scanned = 0;
    let copied = 0;
    let bytesCopied = 0;
    const totalObjects = await this.prisma.assetVersion.count();
    do {
      const page = await this.storage.driver.list('originals/', cursor, 1000);
      for (const object of page.objects) {
        scanned++;
        if (this.remoteConfigured) {
          const existing = await this.remoteClient().send(new HeadObjectCommand({ Bucket: this.config.BACKUP_S3_BUCKET, Key: `objects/${object.key}` })).catch(() => null);
          if (existing && Number(existing.ContentLength) === object.size) continue;
          const source = await this.storage.driver.get(object.key);
          await this.uploadRemote(`objects/${object.key}`, source.body, object.size);
        } else {
          const target = join(resolve(this.config.BACKUP_DIR), 'objects', ...object.key.split('/'));
          const existing = await stat(target).catch(() => null);
          if (existing && existing.size === object.size) continue;
          await mkdir(join(target, '..'), { recursive: true });
          const source = await this.storage.driver.get(object.key);
          const { pipeline } = await import('node:stream/promises');
          const { createWriteStream } = await import('node:fs');
          await pipeline(source.body, createWriteStream(target));
        }
        copied++;
        bytesCopied += object.size;
        if (totalObjects) await ctx.progress(progressBase + Math.min(95 - progressBase, Math.round((scanned / totalObjects) * (95 - progressBase))));
      }
      cursor = page.cursor;
    } while (cursor);
    return { scanned, copied, bytesCopied, destination: this.remoteConfigured ? `s3://${this.config.BACKUP_S3_BUCKET}/objects/` : join(resolve(this.config.BACKUP_DIR), 'objects') };
  }

  /** Removes local backup directories past retention (the asset mirror is kept). */
  private async prune(): Promise<void> {
    const { retentionDays } = await this.settings.backup();
    const cutoff = Date.now() - retentionDays * 86_400_000;
    const root = resolve(this.config.BACKUP_DIR);
    for (const entry of await readdir(root).catch(() => [] as string[])) {
      if (entry === 'objects') continue;
      const info = await stat(join(root, entry)).catch(() => null);
      if (info?.isDirectory() && info.mtimeMs < cutoff) await rm(join(root, entry), { recursive: true, force: true });
    }
  }

  /** Verifies a database backup: checksum + `pg_restore --list` reads the whole archive TOC. */
  async verify(data: Record<string, unknown>) {
    const backup = await this.prisma.backup.findUnique({ where: { id: String(data.backupId) } });
    if (!backup || backup.status !== 'COMPLETED') throw new PermanentJobError('Backup not found or not completed');
    const file = await this.localDump(backup.location!);
    if (!file) return { verified: false, reason: 'This backup has no database dump' };
    const checksum = await fileSha256(file.path);
    if (backup.checksum && checksum !== backup.checksum) throw new PermanentJobError('Checksum mismatch: the backup file is corrupt');
    const toc = (await runProcess(PG_RESTORE, ['--list', file.path], { timeoutMs: 600_000 })).toString('utf8');
    const tables = (toc.match(/ TABLE DATA /g) ?? []).length;
    await file.cleanup();
    await this.prisma.backup.update({ where: { id: backup.id }, data: { verifiedAt: new Date() } });
    return { verified: true, checksum, tables };
  }

  private async localDump(location: string): Promise<{ path: string; cleanup: () => Promise<void> } | null> {
    if (location.startsWith('s3://')) {
      const key = `${location.replace(`s3://${this.config.BACKUP_S3_BUCKET}/`, '')}database.dump`;
      const res = await this.remoteClient().send(new GetObjectCommand({ Bucket: this.config.BACKUP_S3_BUCKET, Key: key })).catch(() => null);
      if (!res?.Body) return null;
      const dir = join(this.config.tempDir, `restore-${Date.now()}`);
      await mkdir(dir, { recursive: true });
      const path = join(dir, 'database.dump');
      const { pipeline } = await import('node:stream/promises');
      const { createWriteStream } = await import('node:fs');
      await pipeline(res.Body as Readable, createWriteStream(path));
      return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
    }
    const path = join(location, 'database.dump');
    return (await stat(path).catch(() => null)) ? { path, cleanup: async () => undefined } : null;
  }

  /**
   * Restores a backup. Maintenance mode is enabled for the duration. Database restore replaces
   * current data (`pg_restore --clean`); asset restore copies back any missing originals.
   */
  async restore(data: Record<string, unknown>, ctx: JobContext) {
    const backup = await this.prisma.backup.findUnique({ where: { id: String(data.backupId) } });
    if (!backup || backup.status !== 'COMPLETED') throw new PermanentJobError('Backup not found or not completed');
    const scope = (['DATABASE', 'ASSETS', 'FULL'] as const).find((k) => k === data.scope) ?? backup.kind;
    const previous = await this.settings.maintenance();
    await this.settings.set('maintenance', { enabled: true, message: 'Restoring from backup. The platform will be back shortly.' });
    const result: Record<string, unknown> = { backupId: backup.id, scope };
    try {
      if (scope === 'ASSETS' || scope === 'FULL') result.assets = await this.restoreAssets(ctx);
      if (scope === 'DATABASE' || scope === 'FULL') {
        const file = await this.localDump(backup.location!);
        if (!file) throw new PermanentJobError('This backup has no database dump');
        await runProcess(PG_RESTORE, ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--single-transaction', `--dbname=${libpqUrl(this.config.DATABASE_URL)}`, file.path], { timeoutMs: 3 * 3600_000 });
        await file.cleanup();
        result.database = 'restored';
        // Rows created after the backup no longer exist; the restored Backup table may not know this restore.
        await this.prisma.backup.upsert({ where: { id: backup.id }, create: { ...backup, restoredAt: new Date() }, update: { restoredAt: new Date() } }).catch(() => undefined);
      }
      await this.audit.record({ category: 'ADMIN', action: 'backup.restored', targetType: 'backup', targetId: backup.id, metadata: { scope } });
      return result;
    } finally {
      await this.settings.set('maintenance', previous.enabled ? previous : { ...previous, enabled: false });
    }
  }

  private async restoreAssets(ctx: JobContext) {
    let restored = 0;
    let checked = 0;
    const versions = await this.prisma.assetVersion.findMany({ where: { size: { gt: 0 } }, select: { objectKey: true, size: true, mime: true } });
    for (const v of versions) {
      checked++;
      const head = await this.storage.driver.head(v.objectKey);
      if (head && head.size === Number(v.size)) continue;
      let body: Readable | null = null;
      if (this.remoteConfigured) {
        const res = await this.remoteClient().send(new GetObjectCommand({ Bucket: this.config.BACKUP_S3_BUCKET, Key: `objects/${v.objectKey}` })).catch(() => null);
        body = (res?.Body as Readable) ?? null;
      } else {
        const path = join(resolve(this.config.BACKUP_DIR), 'objects', ...v.objectKey.split('/'));
        if (await stat(path).catch(() => null)) body = createReadStream(path);
      }
      if (!body) continue;
      await this.storage.driver.put(v.objectKey, body, { contentType: v.mime, contentLength: Number(v.size) });
      restored++;
      if (versions.length) await ctx.progress(Math.round((checked / versions.length) * 50));
    }
    return { checked, restored };
  }
}
