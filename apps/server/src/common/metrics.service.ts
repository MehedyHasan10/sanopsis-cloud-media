import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

/** Prometheus metrics for one process. Exposed on /metrics (internal network only). */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpDuration = new Histogram({
    name: 'cloudmedia_http_request_duration_seconds',
    help: 'HTTP request latency',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [this.registry],
  });

  readonly deliveredBytes = new Counter({
    name: 'cloudmedia_delivered_bytes_total',
    help: 'Bytes delivered by the media origin',
    labelNames: ['kind'],
    registers: [this.registry],
  });

  readonly deliveryRequests = new Counter({
    name: 'cloudmedia_delivery_requests_total',
    help: 'Media delivery requests',
    labelNames: ['kind', 'cache', 'status'],
    registers: [this.registry],
  });

  readonly transformDuration = new Histogram({
    name: 'cloudmedia_transform_duration_seconds',
    help: 'Time to render a new image derivative',
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
    registers: [this.registry],
  });

  readonly activeTransforms = new Gauge({
    name: 'cloudmedia_active_transforms',
    help: 'Image transformations currently rendering',
    registers: [this.registry],
  });

  readonly jobDuration = new Histogram({
    name: 'cloudmedia_job_duration_seconds',
    help: 'Background job duration',
    labelNames: ['queue', 'type', 'status'],
    buckets: [0.1, 0.5, 1, 5, 15, 60, 300, 900, 3600],
    registers: [this.registry],
  });

  readonly uploads = new Counter({
    name: 'cloudmedia_uploads_total',
    help: 'Upload attempts',
    labelNames: ['result'],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'cloudmedia_' });
  }
}
