'use client';

import { useMemo, useRef, useState } from 'react';
import { Download, History, ListTree, Play, Plus, RotateCcw, Square, Trash2, Wand2, X } from 'lucide-react';
import type { ProjectDto } from '@cloudmedia/shared';
import { CONSOLE_ENDPOINTS, HTTP_METHODS, METHOD_CLASS, type ConsoleEndpoint, type HttpMethod } from '@/components/api-keys/console-endpoints';
import { HttpStatusBadge } from '@/components/common/badges';
import { CodeBlock, JsonView } from '@/components/common/code-block';
import { CopyButton } from '@/components/common/copy-button';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api/client';
import { useConfig } from '@/lib/config';
import { cn, formatBytes, formatMs, formatRelative, saveBlob, storageGetJson, storageSetJson } from '@/lib/utils';

const HISTORY_KEY = 'cloudmedia.api-console.history';
const HISTORY_LIMIT = 10;
const BODY_METHODS = new Set<HttpMethod>(['POST', 'PUT', 'PATCH', 'DELETE']);
const TOKEN = /:([A-Za-z_][A-Za-z0-9_]*)/g;

interface QueryRow {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
}

interface HistoryEntry {
  id: string;
  method: HttpMethod;
  path: string;
  params: Record<string, string>;
  query: Array<Omit<QueryRow, 'id'>>;
  body: string;
  status: number | null;
  durationMs: number | null;
  at: string;
}

interface ConsoleResponse {
  method: HttpMethod;
  url: string;
  status: number;
  statusText: string;
  durationMs: number;
  size: number;
  contentType: string;
  headers: Array<[string, string]>;
  kind: 'json' | 'text' | 'binary' | 'empty';
  json?: unknown;
  text?: string;
  blob?: Blob;
  filename: string | null;
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function pathTokens(path: string): string[] {
  return [...new Set([...path.matchAll(TOKEN)].map((m) => m[1]!))];
}

/** Substitutes `:name` tokens. Unfilled tokens are kept as-is when `keepEmpty` (for the cURL preview). */
function resolvePath(path: string, params: Record<string, string>, keepEmpty = false): string {
  return path.replace(TOKEN, (match, name: string) => {
    const value = params[name]?.trim();
    if (!value) return keepEmpty ? match : '';
    return encodeURIComponent(value);
  });
}

function pathProblem(path: string): string | null {
  if (!path.trim()) return 'Enter a path such as /assets';
  if (!path.startsWith('/')) return 'The path must start with / (relative to /api/v1)';
  if (path.startsWith('//') || path.includes('://')) return 'Enter a path relative to /api/v1, not a full URL';
  if (path.includes('?') || path.includes('#')) return 'Add query parameters in the table below instead of the path';
  if (path.split('/').some((segment) => segment === '..' || segment === '.')) return 'Relative segments (. or ..) are not allowed';
  return null;
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  return /filename="?([^";]+)"?/i.exec(header)?.[1] ?? null;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function projectRow(projectId: string): QueryRow {
  return { id: 'projectId', key: 'projectId', value: projectId, enabled: true };
}

export function ApiConsole({ projectId, project }: { projectId: string; project: ProjectDto }) {
  const { apiUrl } = useConfig();
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [path, setPath] = useState('/assets');
  const [params, setParams] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<QueryRow[]>(() => [projectRow(projectId), { id: 'pageSize', key: 'pageSize', value: '10', enabled: true }]);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [response, setResponse] = useState<ConsoleResponse | null>(null);
  const [requestError, setRequestError] = useState<unknown>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const tokens = useMemo(() => pathTokens(path), [path]);
  const hasBody = BODY_METHODS.has(method);
  const pathError = pathProblem(path);
  const missingParams = tokens.filter((t) => !params[t]?.trim());

  const parsedBody = useMemo((): { ok: true; value: unknown; empty: boolean } | { ok: false; error: string } => {
    if (!hasBody || !body.trim()) return { ok: true, value: undefined, empty: true };
    try {
      return { ok: true, value: JSON.parse(body) as unknown, empty: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
    }
  }, [body, hasBody]);

  const activeQuery = useMemo(() => rows.filter((r) => r.enabled && r.key.trim()).map((r) => [r.key.trim(), r.value] as const), [rows]);
  const canSend = !sending && !pathError && missingParams.length === 0 && parsedBody.ok;

  const curl = useMemo(() => {
    const qs = new URLSearchParams();
    // With API credentials the project is implied by the key.
    for (const [k, v] of activeQuery) if (k !== 'projectId' && v !== '') qs.append(k, v);
    const query = qs.toString();
    const url = `${apiUrl}/api/v1${resolvePath(path, params, true)}${query ? `?${query}` : ''}`;
    const lines = [`curl${method === 'GET' ? '' : ` -X ${method}`} ${shellQuote(url)}`, `  -u "<api_key>:<api_secret>"`];
    if (hasBody && parsedBody.ok && !parsedBody.empty) {
      lines.push(`  -H 'Content-Type: application/json'`, `  -d ${shellQuote(JSON.stringify(parsedBody.value))}`);
    }
    return lines.join(' \\\n');
  }, [activeQuery, apiUrl, path, params, method, hasBody, parsedBody]);

  const loadHistory = () => setHistory(storageGetJson<HistoryEntry[]>(HISTORY_KEY, []).slice(0, HISTORY_LIMIT));

  const remember = (entry: HistoryEntry) => {
    const previous = storageGetJson<HistoryEntry[]>(HISTORY_KEY, []);
    const next = [entry, ...previous].slice(0, HISTORY_LIMIT);
    storageSetJson(HISTORY_KEY, next);
    setHistory(next);
  };

  const choose = (endpoint: ConsoleEndpoint) => {
    setMethod(endpoint.method);
    setPath(endpoint.path);
    const nextParams: Record<string, string> = {};
    // Convenience: project-scoped detail routes default to the current project.
    if (endpoint.path === '/projects/:id') nextParams.id = projectId;
    setParams(nextParams);
    setRows([
      projectRow(projectId),
      ...Object.entries(endpoint.query ?? {}).map(([key, value]) => ({ id: newId(), key, value, enabled: true })),
    ]);
    setBody(endpoint.body === undefined ? '' : JSON.stringify(endpoint.body, null, 2));
    setResponse(null);
    setRequestError(null);
    setPickerOpen(false);
  };

  const restore = (entry: HistoryEntry) => {
    setMethod(entry.method);
    setPath(entry.path);
    setParams(entry.params);
    setRows(entry.query.map((q) => ({ ...q, id: newId() })));
    setBody(entry.body);
    setResponse(null);
    setRequestError(null);
  };

  const reset = () => {
    setMethod('GET');
    setPath('/assets');
    setParams({});
    setRows([projectRow(projectId)]);
    setBody('');
    setResponse(null);
    setRequestError(null);
  };

  const send = async () => {
    if (!canSend || !parsedBody.ok) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setSending(true);
    setRequestError(null);
    const resolved = resolvePath(path, params);
    const query = Object.fromEntries(activeQuery);
    let requestBody: unknown = undefined;
    let headers: Record<string, string> | undefined;
    if (hasBody && !parsedBody.empty) {
      if (parsedBody.value !== null && typeof parsedBody.value === 'object') {
        requestBody = parsedBody.value;
      } else {
        // JSON primitives are sent verbatim with an explicit content type.
        requestBody = body.trim();
        headers = { 'Content-Type': 'application/json' };
      }
    }
    const started = performance.now();
    let status: number | null = null;
    let durationMs: number | null = null;
    try {
      const res = await api.raw(method, resolved, { query, body: requestBody, headers, projectId, signal: controller.signal });
      const blob = await res.blob();
      durationMs = performance.now() - started;
      status = res.status;
      const contentType = res.headers.get('content-type') ?? '';
      const result: ConsoleResponse = {
        method,
        url: res.url,
        status: res.status,
        statusText: res.statusText,
        durationMs,
        size: blob.size,
        contentType,
        headers: [...res.headers.entries()],
        kind: 'empty',
        filename: filenameFromDisposition(res.headers.get('content-disposition')),
      };
      if (blob.size === 0) {
        result.kind = 'empty';
      } else if (/json/i.test(contentType)) {
        const text = await blob.text();
        try {
          result.json = JSON.parse(text) as unknown;
          result.kind = 'json';
        } catch {
          result.text = text;
          result.kind = 'text';
        }
      } else if (/^text\/|xml|javascript|csv|x-mpegurl/i.test(contentType)) {
        result.text = await blob.text();
        result.kind = 'text';
      } else {
        result.blob = blob;
        result.kind = 'binary';
      }
      setResponse(result);
    } catch (err) {
      durationMs = performance.now() - started;
      setResponse(null);
      setRequestError(err);
    } finally {
      setSending(false);
      abortRef.current = null;
      remember({
        id: newId(),
        method,
        path,
        params,
        query: rows.map(({ key, value, enabled }) => ({ key, value, enabled })),
        body: hasBody ? body : '',
        status,
        durationMs,
        at: new Date().toISOString(),
      });
    }
  };

  const updateRow = (id: string, patch: Partial<QueryRow>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const endpointGroups = useMemo(() => {
    const groups = new Map<string, ConsoleEndpoint[]>();
    for (const e of CONSOLE_ENDPOINTS) groups.set(e.group, [...(groups.get(e.group) ?? []), e]);
    return [...groups.entries()];
  }, []);

  return (
    <div
      className="grid gap-6 xl:grid-cols-2"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void send();
        }
      }}
    >
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Request</CardTitle>
          <CardDescription>
            Sent with your dashboard session for {project.name} (<span className="font-mono text-xs">X-Project-Id</span>). Real data is read and
            changed.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Select value={method} onValueChange={(v) => setMethod(v as HttpMethod)}>
              <SelectTrigger className={cn('w-full font-mono font-semibold sm:w-28', METHOD_CLASS[method])} aria-label="HTTP method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HTTP_METHODS.map((m) => (
                  <SelectItem key={m} value={m} className={cn('font-mono font-semibold', METHOD_CLASS[m])}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex min-w-0 flex-1 items-center rounded-md border border-input shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30">
              <span className="hidden pl-3 font-mono text-xs text-muted-foreground sm:inline">/api/v1</span>
              <input
                value={path}
                onChange={(e) => setPath(e.target.value)}
                aria-label="Request path"
                aria-invalid={pathError ? true : undefined}
                spellCheck={false}
                autoComplete="off"
                className="h-9 min-w-0 flex-1 bg-transparent px-2 font-mono text-sm outline-none"
                placeholder="/assets"
              />
            </div>
            {sending ? (
              <Button variant="outline" onClick={() => abortRef.current?.abort()}>
                <Square className="size-4" /> Cancel
              </Button>
            ) : (
              <Button onClick={() => void send()} disabled={!canSend}>
                <Play className="size-4" /> Send
              </Button>
            )}
          </div>
          {pathError ? <p className="-mt-3 text-sm text-destructive">{pathError}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <ListTree className="size-4" /> Endpoints
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[min(32rem,calc(100vw-2rem))] p-0">
                <Command>
                  <CommandInput placeholder="Search endpoints…" />
                  <CommandList className="max-h-80">
                    <CommandEmpty>No endpoint found.</CommandEmpty>
                    {endpointGroups.map(([group, items]) => (
                      <CommandGroup key={group} heading={group}>
                        {items.map((e) => (
                          <CommandItem key={`${e.method} ${e.path}`} value={`${e.method} ${e.path} ${e.description}`} onSelect={() => choose(e)}>
                            <span className={cn('w-14 shrink-0 font-mono text-[11px] font-semibold', METHOD_CLASS[e.method])}>{e.method}</span>
                            <span className="truncate font-mono text-xs">{e.path}</span>
                            <span className="ml-auto hidden truncate pl-2 text-xs text-muted-foreground sm:block">{e.description}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <Popover onOpenChange={(open) => open && loadHistory()}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <History className="size-4" /> History
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[min(28rem,calc(100vw-2rem))] p-0">
                <div className="flex items-center justify-between border-b px-3 py-2">
                  <p className="text-sm font-medium">Last {HISTORY_LIMIT} requests</p>
                  {history.length ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7"
                      onClick={() => {
                        storageSetJson(HISTORY_KEY, []);
                        setHistory([]);
                      }}
                    >
                      <Trash2 className="size-3.5" /> Clear
                    </Button>
                  ) : null}
                </div>
                {history.length === 0 ? (
                  <p className="p-4 text-center text-sm text-muted-foreground">Requests you send are kept here (in this browser only).</p>
                ) : (
                  <ul className="max-h-80 divide-y overflow-y-auto">
                    {history.map((h) => (
                      <li key={h.id}>
                        <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none" onClick={() => restore(h)}>
                          <span className={cn('w-14 shrink-0 font-mono text-[11px] font-semibold', METHOD_CLASS[h.method])}>{h.method}</span>
                          <span className="min-w-0 flex-1 truncate font-mono text-xs">{resolvePath(h.path, h.params, true)}</span>
                          {h.status !== null ? <HttpStatusBadge status={h.status} /> : <Badge variant="muted">ERR</Badge>}
                          <span className="hidden w-20 shrink-0 text-right text-[11px] text-muted-foreground sm:block">{formatRelative(h.at)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </PopoverContent>
            </Popover>
            <Button variant="ghost" size="sm" onClick={reset}>
              <RotateCcw className="size-4" /> Reset
            </Button>
            <span className="ml-auto hidden items-center gap-1 text-xs text-muted-foreground md:flex">
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Enter</Kbd>
              </KbdGroup>
              to send
            </span>
          </div>

          {tokens.length > 0 ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">Path parameters</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {tokens.map((token) => (
                  <div key={token} className="space-y-1">
                    <Label htmlFor={`param-${token}`} className="font-mono text-xs">
                      :{token}
                    </Label>
                    <Input
                      id={`param-${token}`}
                      value={params[token] ?? ''}
                      onChange={(e) => setParams((p) => ({ ...p, [token]: e.target.value }))}
                      className="font-mono text-xs md:text-xs"
                      placeholder={token === 'id' ? 'UUID' : token}
                      aria-invalid={!params[token]?.trim() || undefined}
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">Query parameters</p>
              <Button variant="ghost" size="sm" onClick={() => setRows((r) => [...r, { id: newId(), key: '', value: '', enabled: true }])}>
                <Plus className="size-4" /> Add
              </Button>
            </div>
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No query parameters.</p>
            ) : (
              <div className="space-y-1.5">
                {rows.map((row) => (
                  <div key={row.id} className="flex items-center gap-2">
                    <Checkbox checked={row.enabled} onCheckedChange={(v) => updateRow(row.id, { enabled: v === true })} aria-label={`Include ${row.key || 'parameter'}`} />
                    <Input
                      value={row.key}
                      onChange={(e) => updateRow(row.id, { key: e.target.value })}
                      placeholder="key"
                      aria-label="Parameter name"
                      className={cn('h-8 w-2/5 font-mono text-xs md:text-xs', !row.enabled && 'opacity-50')}
                    />
                    <Input
                      value={row.value}
                      onChange={(e) => updateRow(row.id, { value: e.target.value })}
                      placeholder="value"
                      aria-label={`Value of ${row.key || 'parameter'}`}
                      className={cn('h-8 flex-1 font-mono text-xs md:text-xs', !row.enabled && 'opacity-50')}
                    />
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove ${row.key || 'parameter'}`} onClick={() => setRows((list) => list.filter((r) => r.id !== row.id))}>
                      <X className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">Parameters with an empty value are not sent.</p>
          </div>

          {hasBody ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="console-body">JSON body</Label>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!parsedBody.ok || ('empty' in parsedBody && parsedBody.empty)}
                  onClick={() => {
                    if (parsedBody.ok && !parsedBody.empty) setBody(JSON.stringify(parsedBody.value, null, 2));
                  }}
                >
                  <Wand2 className="size-4" /> Format
                </Button>
              </div>
              <Textarea
                id="console-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={10}
                spellCheck={false}
                placeholder={'{\n  "title": "Example"\n}'}
                className="font-mono text-xs md:text-xs"
                aria-invalid={!parsedBody.ok || undefined}
              />
              {!parsedBody.ok ? <p className="text-sm text-destructive">Invalid JSON: {parsedBody.error}</p> : <p className="text-xs text-muted-foreground">Leave empty to send no body.</p>}
            </div>
          ) : null}

          <div className="space-y-2">
            <p className="text-sm font-medium">Equivalent cURL (API key)</p>
            <CodeBlock code={curl} language="bash" />
          </div>
        </CardContent>
      </Card>

      <ResponsePanel response={response} error={requestError} sending={sending} />
    </div>
  );
}

function ResponsePanel({ response, error, sending }: { response: ConsoleResponse | null; error: unknown; sending: boolean }) {
  const bodyText = response?.kind === 'json' ? JSON.stringify(response.json, null, 2) : (response?.text ?? '');
  return (
    <Card className="h-fit xl:sticky xl:top-4">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Response
          {response ? (
            <>
              <HttpStatusBadge status={response.status} />
              {response.statusText ? <span className="text-sm font-normal text-muted-foreground">{response.statusText}</span> : null}
            </>
          ) : null}
        </CardTitle>
        {response ? (
          <CardDescription className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
            <span>{formatMs(response.durationMs)}</span>
            <span>{formatBytes(response.size)}</span>
            {response.contentType ? <span className="font-mono text-xs">{response.contentType}</span> : null}
          </CardDescription>
        ) : null}
      </CardHeader>
      <CardContent>
        {sending ? (
          <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">Waiting for the response…</div>
        ) : error ? (
          <ErrorState compact error={error} title="The request did not complete" />
        ) : !response ? (
          <div className="flex h-40 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-center text-sm text-muted-foreground">
            <Play className="size-5" aria-hidden />
            Pick an endpoint or type a path, then press Send.
          </div>
        ) : (
          <Tabs defaultValue="body">
            <div className="flex items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="body">Body</TabsTrigger>
                <TabsTrigger value="headers">Headers ({response.headers.length})</TabsTrigger>
              </TabsList>
              {bodyText ? <CopyButton value={bodyText} variant="ghost" size="icon-sm" toastMessage="Response copied" /> : null}
            </div>
            <TabsContent value="body" className="mt-2">
              {response.kind === 'empty' ? (
                <p className="rounded-md border bg-muted/40 p-4 text-sm text-muted-foreground">Empty response body.</p>
              ) : response.kind === 'binary' && response.blob ? (
                <div className="flex flex-col items-start gap-3 rounded-md border bg-muted/40 p-4 text-sm">
                  <p>
                    Binary response · <span className="tabular-nums">{formatBytes(response.size)}</span>
                    {response.filename ? <span className="font-mono text-xs"> · {response.filename}</span> : null}
                  </p>
                  <Button size="sm" variant="outline" onClick={() => saveBlob(response.blob!, response.filename ?? 'response.bin')}>
                    <Download className="size-4" /> Download
                  </Button>
                </div>
              ) : (
                <JsonView value={bodyText} className="max-h-[32rem]" />
              )}
            </TabsContent>
            <TabsContent value="headers" className="mt-2">
              <div className="max-h-[32rem] overflow-auto rounded-md border">
                <table className="w-full text-xs">
                  <tbody className="divide-y">
                    {response.headers.map(([name, value]) => (
                      <tr key={name}>
                        <th scope="row" className="w-1/3 px-3 py-1.5 text-left align-top font-mono font-medium">
                          {name}
                        </th>
                        <td className="break-all px-3 py-1.5 font-mono text-muted-foreground">{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Browsers only expose headers the API allows via CORS.</p>
            </TabsContent>
          </Tabs>
        )}
      </CardContent>
    </Card>
  );
}
