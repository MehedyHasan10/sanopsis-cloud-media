'use client';

import { useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { CodeBlock } from '@/components/common/code-block';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const NODE_SNIPPET = `import crypto from 'node:crypto';
import express from 'express';

const app = express();
const SECRET = process.env.CLOUDMEDIA_WEBHOOK_SECRET;

// Verify against the RAW body, exactly as received (not re-serialised JSON).
app.post('/webhooks/cloudmedia', express.raw({ type: 'application/json' }), (req, res) => {
  const header = req.get('X-CloudMedia-Signature') ?? ''; // "t=<unix>,v1=<hex>"
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=')));
  const timestamp = Number(parts.t);
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300) return res.sendStatus(400);

  const expected = crypto
    .createHmac('sha256', SECRET)
    .update(\`\${parts.t}.\${req.body.toString('utf8')}\`)
    .digest('hex');
  const received = Buffer.from(parts.v1 ?? '', 'hex');
  const valid = received.length === 32 && crypto.timingSafeEqual(received, Buffer.from(expected, 'hex'));
  if (!valid) return res.sendStatus(401);

  const event = JSON.parse(req.body.toString('utf8')); // { id, event, createdAt, projectId, data }
  // Deliveries can be retried: use event.id (also in X-CloudMedia-Delivery) to ignore duplicates.
  res.sendStatus(204);
});`;

const SDK_SNIPPET = `import { verifyWebhookSignatureSync } from '@cloudmedia/sdk';

const valid = verifyWebhookSignatureSync(
  rawBody,                                  // string or Buffer, exactly as received
  request.headers['x-cloudmedia-signature'],
  process.env.CLOUDMEDIA_WEBHOOK_SECRET,
  { tolerance: 300 },                       // seconds
);`;

export function SignatureHelp() {
  const [open, setOpen] = useState(false);
  return (
    <Card className="gap-0">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-muted-foreground" aria-hidden /> Verifying signatures
            </CardTitle>
            <CardDescription>
              Every delivery carries <code className="font-mono text-xs">X-CloudMedia-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;</code> where{' '}
              <code className="font-mono text-xs">v1 = HMAC_SHA256(secret, &quot;&lt;t&gt;.&lt;raw body&gt;&quot;)</code>. Reject requests with an
              invalid signature or a timestamp older than five minutes.
            </CardDescription>
          </div>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" aria-expanded={open}>
              {open ? 'Hide' : 'Show'} example
              <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
            </Button>
          </CollapsibleTrigger>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="space-y-3 pt-4">
            <Tabs defaultValue="node">
              <TabsList>
                <TabsTrigger value="node">Node.js</TabsTrigger>
                <TabsTrigger value="sdk">@cloudmedia/sdk</TabsTrigger>
              </TabsList>
              <TabsContent value="node">
                <CodeBlock code={NODE_SNIPPET} language="js" />
              </TabsContent>
              <TabsContent value="sdk">
                <CodeBlock code={SDK_SNIPPET} language="ts" />
              </TabsContent>
            </Tabs>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>
                Other headers: <code className="font-mono text-xs">X-CloudMedia-Event</code> (event name) and{' '}
                <code className="font-mono text-xs">X-CloudMedia-Delivery</code> (unique delivery id).
              </li>
              <li>Respond with any 2xx status within 10 seconds; anything else is retried with exponential backoff.</li>
              <li>After rotating the secret, update your endpoint — deliveries are signed with the new secret from then on.</li>
            </ul>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
