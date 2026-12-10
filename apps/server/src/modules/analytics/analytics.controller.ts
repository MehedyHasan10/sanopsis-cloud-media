import { Controller, Get, Headers, Inject, Query, Res } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiOperation, ApiProduces, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsUUID, Max, Min } from 'class-validator';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { formatBytes } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AnalyticsService, Interval } from './analytics.service';

class ScopeQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

class RangeQuery extends ScopeQuery {
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsISO8601() to?: string;
}

class SeriesQuery extends RangeQuery {
  @ApiPropertyOptional({ enum: ['day', 'week', 'month', 'year'] }) @IsOptional() @IsIn(['day', 'week', 'month', 'year']) interval?: Interval;
}

class TopQuery extends RangeQuery {
  @ApiPropertyOptional({ enum: ['requests', 'bandwidth', 'downloads', 'uploads', 'storage'] }) @IsOptional() @IsIn(['requests', 'bandwidth', 'downloads', 'uploads', 'storage']) metric?: 'requests' | 'bandwidth' | 'downloads' | 'uploads' | 'storage';
  @ApiPropertyOptional({ example: 10 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

class ExportQuery extends SeriesQuery {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx', 'pdf'] }) @IsOptional() @IsIn(['csv', 'xlsx', 'pdf']) format?: 'csv' | 'xlsx' | 'pdf';
}

const COLUMNS = [
  ['date', 'Date'],
  ['uploads', 'Uploads'],
  ['uploadBytes', 'Upload bytes'],
  ['failedUploads', 'Failed uploads'],
  ['requests', 'Delivery requests'],
  ['bandwidthBytes', 'Bandwidth bytes'],
  ['cacheHits', 'Cache hits'],
  ['cacheMisses', 'Cache misses'],
  ['transformations', 'Transformations'],
  ['downloads', 'Downloads'],
  ['failedRequests', 'Failed requests'],
  ['apiRequests', 'API requests'],
  ['apiErrors', 'API errors'],
  ['processingJobs', 'Processing jobs'],
  ['failedJobs', 'Failed jobs'],
  ['processingMs', 'Processing ms'],
  ['storageBytes', 'Storage bytes'],
] as const;

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  // Neutralise spreadsheet formula injection and quote when needed.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

@ApiTags('Analytics')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller()
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('usage')
  @ApiOperation({ summary: 'Storage, bandwidth, asset and quota usage for a project or organization' })
  usage(@CurrentPrincipal() principal: Principal, @Query() query: ScopeQuery, @Headers('x-project-id') header?: string) {
    return this.analytics.usageSummary(principal, { ...query, projectId: query.projectId ?? header });
  }

  @Get('dashboard/overview')
  @ApiOperation({ summary: 'Dashboard statistics (all values computed from live data)' })
  overview(@CurrentPrincipal() principal: Principal, @Query() query: RangeQuery) {
    return this.analytics.overview(principal, query);
  }

  @Get('analytics/timeseries')
  @ApiOperation({ summary: 'Usage time series bucketed by day/week/month/year (zero-filled)' })
  timeseries(@CurrentPrincipal() principal: Principal, @Query() query: SeriesQuery) {
    return this.analytics.timeseries(principal, query);
  }

  @Get('analytics/top-assets')
  topAssets(@CurrentPrincipal() principal: Principal, @Query() query: TopQuery) {
    return this.analytics.topAssets(principal, { ...query, metric: query.metric as 'requests' | 'bandwidth' | 'downloads' | undefined });
  }

  @Get('analytics/top-projects')
  topProjects(@CurrentPrincipal() principal: Principal, @Query() query: TopQuery) {
    return this.analytics.topProjects(principal, { ...query, metric: query.metric as 'requests' | 'bandwidth' | 'uploads' | 'storage' | undefined });
  }

  @Get('analytics/formats')
  formats(@CurrentPrincipal() principal: Principal, @Query() query: ScopeQuery) {
    return this.analytics.formats(principal, query);
  }

  @Get('analytics/export')
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/pdf')
  @ApiOperation({ summary: 'Download a usage report as CSV, Excel or PDF' })
  async export(@CurrentPrincipal() principal: Principal, @Query() query: ExportQuery, @Res() res: Response) {
    const format = query.format ?? 'csv';
    const { scope, series, top, formats } = await this.analytics.exportData(principal, query);
    const name = `cloudmedia-report-${series.from}-to-${series.to}`;
    const scopeLabel = scope.projectId ? `project ${scope.projectId}` : scope.organizationId ? `organization ${scope.organizationId}` : 'all accessible projects';

    if (format === 'csv') {
      const lines = [COLUMNS.map(([, label]) => csvCell(label)).join(',')];
      for (const p of series.points) lines.push(COLUMNS.map(([key]) => csvCell((p as unknown as Record<string, unknown>)[key])).join(','));
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'Cache-Control': 'no-store' }).send('﻿' + lines.join('\r\n'));
      return;
    }

    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = this.config.APP_NAME;
      workbook.created = new Date();
      const summary = workbook.addWorksheet('Summary');
      summary.columns = [{ header: 'Metric', key: 'metric', width: 32 }, { header: 'Value', key: 'value', width: 28 }];
      summary.addRows([
        { metric: 'Scope', value: scopeLabel },
        { metric: 'From', value: series.from },
        { metric: 'To', value: series.to },
        { metric: 'Interval', value: series.interval },
        { metric: 'Uploads', value: series.totals.uploads },
        { metric: 'Failed uploads', value: series.totals.failedUploads },
        { metric: 'Delivery requests', value: series.totals.requests },
        { metric: 'Bandwidth', value: formatBytes(series.totals.bandwidthBytes) },
        { metric: 'Transformations', value: series.totals.transformations },
        { metric: 'Cache hit ratio', value: series.totals.cacheHitRatio === null ? 'n/a' : `${(series.totals.cacheHitRatio * 100).toFixed(1)}%` },
        { metric: 'API requests', value: series.totals.apiRequests },
        { metric: 'Avg processing time (ms)', value: series.totals.avgProcessingMs ?? 'n/a' },
      ]);
      const sheet = workbook.addWorksheet('Time series');
      sheet.columns = COLUMNS.map(([key, header]) => ({ header, key, width: key === 'date' ? 12 : 16 }));
      sheet.addRows(series.points);
      const topSheet = workbook.addWorksheet('Top assets');
      topSheet.columns = [
        { header: 'Public id', key: 'publicId', width: 40 },
        { header: 'Format', key: 'format', width: 10 },
        { header: 'Requests', key: 'requests', width: 12 },
        { header: 'Downloads', key: 'downloads', width: 12 },
        { header: 'Bandwidth bytes', key: 'bandwidthBytes', width: 18 },
      ];
      topSheet.addRows(top as object[]);
      const formatSheet = workbook.addWorksheet('Formats');
      formatSheet.columns = [{ header: 'Format', key: 'format', width: 12 }, { header: 'Category', key: 'category', width: 12 }, { header: 'Assets', key: 'count', width: 10 }, { header: 'Bytes', key: 'bytes', width: 18 }];
      formatSheet.addRows(formats);
      for (const ws of workbook.worksheets) ws.getRow(1).font = { bold: true };
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"`, 'Cache-Control': 'no-store' });
      await workbook.xlsx.write(res);
      res.end();
      return;
    }

    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${this.config.APP_NAME} usage report`, Author: this.config.APP_NAME } });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}.pdf"`, 'Cache-Control': 'no-store' });
    doc.pipe(res);
    doc.fontSize(20).fillColor('#4f46e5').text(`${this.config.APP_NAME} usage report`);
    doc.moveDown(0.3).fontSize(10).fillColor('#475569').text(`${scopeLabel} · ${series.from} to ${series.to} (${series.interval}) · generated ${new Date().toISOString()}`);
    doc.moveDown();
    const t = series.totals;
    const summaryRows: [string, string][] = [
      ['Uploads', `${t.uploads} (${formatBytes(t.uploadBytes)}), ${t.failedUploads} failed`],
      ['Delivery requests', `${t.requests} (${t.failedRequests} failed)`],
      ['Bandwidth', formatBytes(t.bandwidthBytes)],
      ['Transformations', `${t.transformations}`],
      ['Cache hit ratio', t.cacheHitRatio === null ? 'n/a' : `${(t.cacheHitRatio * 100).toFixed(1)}%`],
      ['Downloads', `${t.downloads}`],
      ['API requests', `${t.apiRequests} (${t.apiErrors} errors)`],
      ['Processing jobs', `${t.processingJobs} (${t.failedJobs} failed, avg ${t.avgProcessingMs ?? 'n/a'} ms)`],
      ['Storage', t.storageBytes === null ? 'n/a' : formatBytes(t.storageBytes)],
    ];
    doc.fillColor('#0f172a').fontSize(13).text('Summary');
    doc.moveDown(0.3).fontSize(10);
    for (const [k, v] of summaryRows) doc.fillColor('#64748b').text(k, { continued: true, width: 180 }).fillColor('#0f172a').text(`   ${v}`);
    doc.moveDown().fontSize(13).fillColor('#0f172a').text('Time series');
    doc.moveDown(0.3).fontSize(8);
    const cols = [['date', 70], ['uploads', 50], ['requests', 60], ['bandwidthBytes', 80], ['transformations', 70], ['apiRequests', 60], ['failedRequests', 60]] as const;
    let y = doc.y;
    let x = 48;
    for (const [key, width] of cols) {
      doc.fillColor('#64748b').text(COLUMNS.find(([k]) => k === key)![1], x, y, { width });
      x += width;
    }
    y += 14;
    for (const p of series.points) {
      if (y > 780) {
        doc.addPage();
        y = 48;
      }
      x = 48;
      for (const [key, width] of cols) {
        const raw = (p as unknown as Record<string, number | string>)[key];
        doc.fillColor('#0f172a').text(key === 'bandwidthBytes' ? formatBytes(Number(raw)) : String(raw), x, y, { width });
        x += width;
      }
      y += 12;
    }
    if (top.length) {
      doc.addPage().fontSize(13).fillColor('#0f172a').text('Most accessed assets');
      doc.moveDown(0.3).fontSize(9);
      for (const a of top as { publicId: string; requests: number; bandwidthBytes: number; downloads: number }[]) {
        doc.fillColor('#0f172a').text(`${a.publicId} — ${a.requests} requests, ${a.downloads} downloads, ${formatBytes(a.bandwidthBytes)}`);
      }
    }
    doc.end();
  }
}
