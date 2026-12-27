import https from 'node:https';
import { Router } from 'express';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

import { asyncHandler } from '../../utils/http.js';
import { proxiesRepository } from '../../context.js';

import type { ProxyInput, ProxyRequest, ProxyResponse, ProxyUpdateInput } from './proxy.interface.js';
import type { GeoResponse, ProxyCheckParams, ProxyCheckResult, ProxyCheckStatusResult } from './proxy.interface.js';

const router = Router();

const GEO_CHECK_URL = 'https://get.geojs.io/v1/ip/geo.json';
const TIMEOUT_MS = 12_000;
const MAX_PROXY_IMPORT_ITEMS = 2_000;
const PROXY_CHECK_CONCURRENCY = 20;


async function performProxyCheck(params: ProxyCheckParams): Promise<ProxyCheckResult> {
  const { host, password = '', port: rawPort, type = 'http', username = '' } = params;

  if (!host || !rawPort) {
    throw new Error('Missing proxy host or port');
  }

  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid proxy_port');
  }

  const encodedUser = username ? encodeURIComponent(username) : '';
  const encodedPass = password ? encodeURIComponent(password) : '';
  const auth = encodedUser ? `${encodedUser}:${encodedPass}@` : '';
  const normalizedType = type.toLowerCase();
  const scheme = normalizedType === 'socks5' ? 'socks5' : normalizedType === 'socks4' ? 'socks4' : 'http';
  const proxyUrl = `${scheme}://${auth}${host}:${port}`;
  const agent =
    scheme === 'socks5' || scheme === 'socks4' ? new SocksProxyAgent(proxyUrl) : new HttpsProxyAgent(proxyUrl);

  return new Promise<ProxyCheckResult>((resolve, reject) => {
    const request = https.get(
      GEO_CHECK_URL,
      {
        agent,
        headers: { 'User-Agent': 'botzvn-proxy-checker/1.0' },
      },
      (response) => {
        if (response.statusCode !== 200) {
          clearTimeout(timer);
          response.resume();
          reject(new Error(`External service returned HTTP ${response.statusCode}`));

          return;
        }

        let data = '';

        response.on('data', (chunk: Buffer | string) => {
          data += chunk;
        });

        response.on('end', () => {
          clearTimeout(timer);
          try {
            const json = JSON.parse(data) as GeoResponse;
            resolve({
              city: json.city,
              country: json.country || json.country_code,
              ip: json.ip,
              lat: json.latitude,
              lon: json.longitude,
              ok: true,
              org: json.organization_name,
              timezone: json.timezone,
            });
          } catch {
            reject(new Error('Invalid response from geo service'));
          }
        });
      },
    );

    const timer = setTimeout(() => {
      request.destroy();
      reject(new Error('Proxy timeout'));
    }, TIMEOUT_MS);

    request.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

router.get(
  '/',
  asyncHandler<ProxyRequest, ProxyResponse>(async (_req, res) => {
    const list = await proxiesRepository.list();

    return res.json(list);
  }),
);

router.post(
  '/',
  asyncHandler<ProxyRequest, ProxyResponse>(async (req, res) => {
    const { proxies } = req.body;
    if (!Array.isArray(proxies)) return res.status(400).json({ error: 'Missing proxies array' });

    if (proxies.length > MAX_PROXY_IMPORT_ITEMS) {
      return res.status(400).json({ error: `Proxy import exceeds maximum of ${MAX_PROXY_IMPORT_ITEMS} items` });
    }

    const inserted = await proxiesRepository.createMany(proxies as ProxyInput[]);

    return res.status(201).json({ inserted, success: true });
  }),
);

router.put(
  '/:id',
  asyncHandler<ProxyRequest, ProxyResponse>(async (req, res) => {
    const id = req.params.id;
    if (!id) return res.status(400).json({ error: 'Proxy id is required' });

    const success = await proxiesRepository.update(id, req.body as ProxyUpdateInput);
    if (!success) return res.status(404).json({ error: 'Proxy not found' });

    return res.json({ success: true });
  }),
);

router.delete(
  '/:id',
  asyncHandler<ProxyRequest, ProxyResponse>(async (req, res) => {
    const id = req.params.id;
    if (!id) return res.status(400).json({ error: 'Proxy id is required' });

    const success = await proxiesRepository.delete(id);
    if (!success) return res.status(404).json({ error: 'Proxy not found' });

    return res.json({ success: true });
  }),
);

router.post(
  '/check',
  asyncHandler<ProxyRequest, ProxyResponse>(async (req, res) => {
    const { proxies } = req.body;

    if (Array.isArray(proxies)) {
      if (proxies.length === 0) return res.json({ results: [], success: true });

      const list = await proxiesRepository.getByIds(proxies as string[]);
      const results: ProxyCheckStatusResult[] = [];
      let nextIndex = 0;

      const checkNextProxy = async (): Promise<void> => {
        while (nextIndex < list.length) {
          const proxy = list[nextIndex++];
          if (!proxy) continue;

          const startTime = Date.now();

          try {
            const checkResult = await performProxyCheck({
              host: proxy.host,
              password: proxy.password,
              port: proxy.port,
              type: proxy.type,
              username: proxy.username,
            });

            const latency = Date.now() - startTime;
            const countryCode = checkResult.country || 'UNKNOWN';

            await proxiesRepository.update(proxy.id, { countryCode, latency, status: 'ACTIVE' });
            results.push({ countryCode, id: proxy.id, latency, status: 'ACTIVE' });
          } catch (error) {
            await proxiesRepository.update(proxy.id, { countryCode: null, latency: null, status: 'DEAD' });
            const message = error instanceof Error ? error.message : 'Connection failed';
            results.push({ error: message, id: proxy.id, status: 'DEAD' });
          }
        }
      };

      const workerCount = Math.min(PROXY_CHECK_CONCURRENCY, list.length);
      await Promise.allSettled(Array.from({ length: workerCount }, () => checkNextProxy()));

      return res.json({ results, success: true });
    }

    try {
      const result = await performProxyCheck(req.body as ProxyCheckParams);
      return res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Connection failed';
      return res.json({ error: message, ok: false });
    }
  }),
);

export default router;
