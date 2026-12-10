import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { FolderDto } from '@cloudmedia/shared';
import { isTransformationSegment } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../access/access.service';
import type { Principal } from '../auth/principal';
import type { Folder, Prisma } from '../../generated/prisma/client';

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9_. -]{0,63}$/;

/** Normalises "a/b//c/" → "a/b/c" and validates each segment. Returns '' for the root. */
export function normalizeFolderPath(path: string | undefined | null): string {
  if (!path) return '';
  const segments = path
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length > 20) throw new BadRequestException('Folders can be nested at most 20 levels deep');
  for (const segment of segments) {
    if (!SEGMENT.test(segment) || segment.includes('..')) throw new BadRequestException(`Invalid folder name "${segment}"`);
    if (isTransformationSegment(segment.replace(/ /g, '_')) || /^v\d+$/.test(segment)) throw new BadRequestException(`Folder name "${segment}" is reserved`);
  }
  const normalized = segments.join('/');
  if (normalized.length > 200) throw new BadRequestException('Folder path is too long');
  return normalized;
}

/** Folder names may contain spaces; public ids may not. */
export function folderToPublicIdPrefix(path: string): string {
  return path.replace(/ /g, '_');
}

@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private async toDtos(folders: Folder[]): Promise<FolderDto[]> {
    if (folders.length === 0) return [];
    const ids = folders.map((f) => f.id);
    const [assetCounts, childCounts] = await Promise.all([
      this.prisma.asset.groupBy({ by: ['folderId'], where: { folderId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
      this.prisma.folder.groupBy({ by: ['parentId'], where: { parentId: { in: ids } }, _count: { _all: true } }),
    ]);
    const assets = new Map(assetCounts.map((c) => [c.folderId, c._count._all]));
    const children = new Map(childCounts.map((c) => [c.parentId, c._count._all]));
    return folders.map((f) => ({
      id: f.id,
      name: f.name,
      path: f.path,
      parentId: f.parentId,
      assetCount: assets.get(f.id) ?? 0,
      childCount: children.get(f.id) ?? 0,
      createdAt: f.createdAt.toISOString(),
    }));
  }

  async list(principal: Principal, projectId: string, parentId?: string): Promise<FolderDto[]> {
    await this.access.project(principal, projectId, 'assets:read');
    const where: Prisma.FolderWhereInput = { projectId };
    if (parentId === 'root') where.parentId = null;
    else if (parentId) where.parentId = parentId;
    return this.toDtos(await this.prisma.folder.findMany({ where, orderBy: { path: 'asc' }, take: 5000 }));
  }

  /** Creates every missing folder along `path` and returns the deepest one (null for root). */
  async ensurePath(projectId: string, rawPath: string | undefined | null): Promise<Folder | null> {
    const path = normalizeFolderPath(rawPath);
    if (!path) return null;
    const existing = await this.prisma.folder.findUnique({ where: { projectId_path: { projectId, path } } });
    if (existing) return existing;
    let parent = null as Folder | null;
    let current = '';
    for (const name of path.split('/')) {
      current = current ? `${current}/${name}` : name;
      parent = await this.prisma.folder.upsert({
        where: { projectId_path: { projectId, path: current } },
        create: { projectId, name, path: current, parentId: parent?.id ?? null },
        update: {},
      });
    }
    return parent;
  }

  async create(principal: Principal, projectId: string, input: { name?: string; parentId?: string | null; path?: string }): Promise<FolderDto> {
    const { project } = await this.access.project(principal, projectId, 'assets:write');
    let path: string;
    if (input.path) {
      path = normalizeFolderPath(input.path);
    } else {
      const name = normalizeFolderPath(input.name);
      if (!name || name.includes('/')) throw new BadRequestException('Provide a folder name (or a full path)');
      let parentPath = '';
      if (input.parentId) {
        const parent = await this.prisma.folder.findFirst({ where: { id: input.parentId, projectId } });
        if (!parent) throw new NotFoundException('Parent folder not found');
        parentPath = parent.path;
      }
      path = parentPath ? `${parentPath}/${name}` : name;
    }
    if (!path) throw new BadRequestException('Folder path is required');
    if (await this.prisma.folder.findUnique({ where: { projectId_path: { projectId, path } } })) throw new ConflictException('A folder with this path already exists');
    const folder = (await this.ensurePath(projectId, path))!;
    await this.audit.record({ category: 'DATA', action: 'folder.created', organizationId: project.organizationId, projectId, targetType: 'folder', targetId: folder.id, metadata: { path } });
    return (await this.toDtos([folder]))[0]!;
  }

  /**
   * Rename and/or move a folder. Descendant folder paths are rewritten, and assets whose public
   * id lives under the old path get their public id moved too (their URLs change accordingly).
   */
  async update(principal: Principal, id: string, input: { name?: string; parentId?: string | null }): Promise<FolderDto> {
    const folder = await this.prisma.folder.findUnique({ where: { id } });
    if (!folder) throw new NotFoundException('Folder not found');
    const { project } = await this.access.project(principal, folder.projectId, 'assets:write');
    const name = input.name !== undefined ? normalizeFolderPath(input.name) : folder.name;
    if (!name || name.includes('/')) throw new BadRequestException('Invalid folder name');
    let parentPath = folder.path.includes('/') ? folder.path.slice(0, folder.path.lastIndexOf('/')) : '';
    let parentId = folder.parentId;
    if (input.parentId !== undefined) {
      if (input.parentId === null) {
        parentPath = '';
        parentId = null;
      } else {
        const parent = await this.prisma.folder.findFirst({ where: { id: input.parentId, projectId: folder.projectId } });
        if (!parent) throw new NotFoundException('Target folder not found');
        if (parent.id === folder.id || parent.path === folder.path || parent.path.startsWith(`${folder.path}/`)) throw new BadRequestException('A folder cannot be moved into itself');
        parentPath = parent.path;
        parentId = parent.id;
      }
    }
    const newPath = parentPath ? `${parentPath}/${name}` : name;
    if (newPath === folder.path) return (await this.toDtos([folder]))[0]!;
    if (await this.prisma.folder.findUnique({ where: { projectId_path: { projectId: folder.projectId, path: newPath } } })) throw new ConflictException('A folder with this path already exists');

    const oldPrefix = folderToPublicIdPrefix(folder.path);
    const newPrefix = folderToPublicIdPrefix(newPath);
    await this.prisma.$transaction(async (tx) => {
      const conflicts = await tx.$queryRaw<{ count: bigint }[]>`
        SELECT count(*)::bigint AS count FROM "Asset" a
        WHERE a."projectId" = ${folder.projectId}::uuid AND a."deletedAt" IS NULL AND a."publicId" LIKE ${newPrefix + '/%'}
          AND EXISTS (SELECT 1 FROM "Asset" b WHERE b."projectId" = a."projectId" AND b."deletedAt" IS NULL
                      AND b."publicId" LIKE ${oldPrefix + '/%'} AND ${newPrefix} || substr(b."publicId", ${oldPrefix.length + 1}) = a."publicId")`;
      if (Number(conflicts[0]?.count ?? 0) > 0) throw new ConflictException('Moving this folder would create duplicate public ids');
      await tx.folder.update({ where: { id }, data: { name, path: newPath, parentId } });
      await tx.$executeRaw`
        UPDATE "Folder" SET path = ${newPath} || substr(path, ${folder.path.length + 1})
        WHERE "projectId" = ${folder.projectId}::uuid AND path LIKE ${folder.path + '/%'}`;
      await tx.$executeRaw`
        UPDATE "Asset" SET "publicId" = ${newPrefix} || substr("publicId", ${oldPrefix.length + 1}), "updatedAt" = now()
        WHERE "projectId" = ${folder.projectId}::uuid AND "publicId" LIKE ${oldPrefix + '/%'}`;
    });
    await this.audit.record({ category: 'DATA', action: 'folder.updated', organizationId: project.organizationId, projectId: folder.projectId, targetType: 'folder', targetId: id, metadata: { from: folder.path, to: newPath } });
    return (await this.toDtos([await this.prisma.folder.findUniqueOrThrow({ where: { id } })]))[0]!;
  }

  /** Deletes a folder tree; assets inside are moved to the recycle bin (restorable). */
  async remove(principal: Principal, id: string): Promise<{ trashedAssets: number }> {
    const folder = await this.prisma.folder.findUnique({ where: { id } });
    if (!folder) throw new NotFoundException('Folder not found');
    const { project } = await this.access.project(principal, folder.projectId, 'assets:delete');
    const folders = await this.prisma.folder.findMany({ where: { projectId: folder.projectId, OR: [{ id }, { path: { startsWith: `${folder.path}/` } }] }, select: { id: true } });
    const folderIds = folders.map((f) => f.id);
    const now = new Date();
    const deletedById = principal.kind === 'user' ? principal.userId : null;
    const result = await this.prisma.$transaction(async (tx) => {
      const trashed = await tx.asset.updateMany({ where: { folderId: { in: folderIds }, deletedAt: null }, data: { deletedAt: now, deletedById, folderId: null } });
      await tx.asset.updateMany({ where: { folderId: { in: folderIds } }, data: { folderId: null } });
      await tx.folder.deleteMany({ where: { id: { in: folderIds } } });
      return trashed.count;
    });
    await this.audit.record({ category: 'DATA', action: 'folder.deleted', organizationId: project.organizationId, projectId: folder.projectId, targetType: 'folder', targetId: id, metadata: { path: folder.path, trashedAssets: result } });
    return { trashedAssets: result };
  }
}
